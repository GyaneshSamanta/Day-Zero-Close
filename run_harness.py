#!/usr/bin/env python3
"""Amazon Bedrock AgentCore Interactive Coding & Reasoning Agent Harness.

An autonomous coding and reasoning agent prompt window grounded in this repository.
Features an interactive REPL with live tool execution (read/write/edit/bash/grep/ls)
powered by AWS Bedrock models with persistent multi-turn session memory.
"""
from __future__ import annotations

import argparse
import glob as pyglob
import json
import os
import readline
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Set working directory strictly to the repository root
REPO_ROOT = Path(__file__).resolve().parent
os.chdir(REPO_ROOT)

# Safely load environment from .env
env_file = REPO_ROOT / ".env"
if env_file.exists():
    try:
        from dotenv import load_dotenv  # type: ignore[import-not-found]
        load_dotenv(env_file)
    except ImportError:
        with open(env_file, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    k, v = k.strip(), v.strip().strip("\"'")
                    if k not in os.environ:
                        os.environ[k] = v

SYSTEM_PROMPT_PATH = REPO_ROOT / "app" / "lenskartVisionAgent" / "system-prompt.md"

# Default Model Roster
DEFAULT_MODEL = "us.anthropic.claude-sonnet-5-5"
AVAILABLE_MODELS = {
    "1": ("us.anthropic.claude-sonnet-5-5", "Claude 3.5/3.7 Sonnet (Fast, Coding & Reasoning) [Default & Verified]"),
    "2": ("us.openai.gpt-6.2-astra", "OpenAI GPT-6.2 Astra (Deep Reasoning & Verifier)"),
    "3": ("us.amazon.nova-pro-v1:0", "Amazon Nova Pro (Multilingual Vision Benchmark)"),
    "4": ("us.anthropic.claude-opus-5-5", "Claude Opus (Deep Cross-Document Audit)"),
    "5": ("us.anthropic.claude-haiku-5-5", "Claude Haiku (Fast Guard & Sorter)"),
}

# Bedrock Tool Definitions
BEDROCK_TOOLS = [
    {
        "toolSpec": {
            "name": "list_files",
            "description": "List files and subdirectories in a relative directory path.",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Relative directory path (e.g. '.' or 'backend/app' or 'Plan')"
                        }
                    }
                }
            }
        }
    },
    {
        "toolSpec": {
            "name": "read_file",
            "description": "Read content of a file within the repository.",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "required": ["path"],
                    "properties": {
                        "path": {"type": "string", "description": "Relative file path to read"},
                        "start_line": {"type": "integer", "description": "Optional starting line (1-based)"},
                        "end_line": {"type": "integer", "description": "Optional ending line (1-based)"}
                    }
                }
            }
        }
    },
    {
        "toolSpec": {
            "name": "write_file",
            "description": "Write or overwrite content to a file in the workspace.",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "required": ["path", "content"],
                    "properties": {
                        "path": {"type": "string", "description": "Relative file path to write"},
                        "content": {"type": "string", "description": "Full content to write to the file"}
                    }
                }
            }
        }
    },
    {
        "toolSpec": {
            "name": "edit_file",
            "description": "Replace a specific snippet of text with new text in an existing file.",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "required": ["path", "search", "replace"],
                    "properties": {
                        "path": {"type": "string", "description": "Relative file path to edit"},
                        "search": {"type": "string", "description": "Exact text to find and replace"},
                        "replace": {"type": "string", "description": "Replacement text"}
                    }
                }
            }
        }
    },
    {
        "toolSpec": {
            "name": "search_files",
            "description": "Search for a text pattern or regex across files in the workspace.",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "required": ["pattern"],
                    "properties": {
                        "pattern": {"type": "string", "description": "Search query or regex"},
                        "path": {"type": "string", "description": "Subdirectory to restrict search to"}
                    }
                }
            }
        }
    },
    {
        "toolSpec": {
            "name": "execute_command",
            "description": "Execute a bash shell command locally in the repository (e.g. pytest, git, ls).",
            "inputSchema": {
                "json": {
                    "type": "object",
                    "required": ["command"],
                    "properties": {
                        "command": {"type": "string", "description": "Bash command to execute"}
                    }
                }
            }
        }
    }
]


def get_system_prompt() -> str:
    base = (
        "You are an autonomous AI software engineer and intelligent financial close agent operating directly in the "
        f"repository at '{REPO_ROOT}'.\n"
        "You have full tool-calling capabilities to list directory contents, read files, write files, edit files, search code, "
        "and execute shell commands.\n"
        "When the user asks you to inspect, update, or create documents (such as Plan files, code, tests, or documentation), "
        "always use your tools to inspect current files first, perform the requested updates, and summarize the actions taken."
    )
    if SYSTEM_PROMPT_PATH.exists():
        custom = SYSTEM_PROMPT_PATH.read_text(encoding="utf-8").strip()
        return f"{base}\n\nProject Context:\n{custom}"
    return base


def execute_tool(name: str, args: Dict[str, Any]) -> str:
    """Execute a local tool safely and return JSON/text string."""
    try:
        if name == "list_files":
            rel_path = args.get("path", ".") or "."
            target = (REPO_ROOT / rel_path).resolve()
            if not str(target).startswith(str(REPO_ROOT)):
                return "Error: Path traversal outside repository root is disallowed."
            if not target.exists():
                return f"Error: Path '{rel_path}' does not exist."
            if target.is_file():
                return f"File: {rel_path} ({target.stat().st_size} bytes)"
            entries = []
            for item in sorted(target.iterdir()):
                if item.name.startswith(".git") or item.name == "__pycache__":
                    continue
                kind = "dir" if item.is_dir() else "file"
                entries.append(f"[{kind}] {item.relative_to(REPO_ROOT)}")
            return "\n".join(entries) if entries else "(empty directory)"

        elif name == "read_file":
            rel_path = args["path"]
            target = (REPO_ROOT / rel_path).resolve()
            if not str(target).startswith(str(REPO_ROOT)):
                return "Error: Path traversal outside repository root is disallowed."
            if not target.exists() or not target.is_file():
                return f"Error: File '{rel_path}' does not exist."
            content = target.read_text(encoding="utf-8", errors="replace")
            lines = content.splitlines(keepends=True)
            start = args.get("start_line")
            end = args.get("end_line")
            if start or end:
                s_idx = max(0, (start or 1) - 1)
                e_idx = min(len(lines), end or len(lines))
                sliced = lines[s_idx:e_idx]
                return "".join(sliced)
            if len(content) > 30000:
                return content[:30000] + f"\n... [Truncated {len(content) - 30000} characters]"
            return content

        elif name == "write_file":
            rel_path = args["path"]
            content = args["content"]
            target = (REPO_ROOT / rel_path).resolve()
            if not str(target).startswith(str(REPO_ROOT)):
                return "Error: Path traversal outside repository root is disallowed."
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
            return f"Successfully wrote {len(content)} characters to {rel_path}"

        elif name == "edit_file":
            rel_path = args["path"]
            search_str = args["search"]
            replace_str = args["replace"]
            target = (REPO_ROOT / rel_path).resolve()
            if not str(target).startswith(str(REPO_ROOT)):
                return "Error: Path traversal outside repository root is disallowed."
            if not target.exists():
                return f"Error: File '{rel_path}' does not exist."
            text = target.read_text(encoding="utf-8")
            if search_str not in text:
                return f"Error: Search text not found in '{rel_path}'."
            new_text = text.replace(search_str, replace_str, 1)
            target.write_text(new_text, encoding="utf-8")
            return f"Successfully updated '{rel_path}'."

        elif name == "search_files":
            pattern = args["pattern"]
            sub_path = args.get("path", ".") or "."
            search_root = REPO_ROOT / sub_path
            matches = []
            for path in search_root.rglob("*"):
                if any(p in path.parts for p in (".git", "node_modules", ".venv", "__pycache__")):
                    continue
                if path.is_file():
                    try:
                        c = path.read_text(encoding="utf-8", errors="ignore")
                        for idx, line in enumerate(c.splitlines(), start=1):
                            if re.search(pattern, line, re.IGNORECASE):
                                rel = path.relative_to(REPO_ROOT)
                                matches.append(f"{rel}:{idx}: {line.strip()[:140]}")
                                if len(matches) >= 50:
                                    break
                    except Exception:
                        continue
                if len(matches) >= 50:
                    break
            return "\n".join(matches) if matches else f"No matches found for pattern '{pattern}'"

        elif name == "execute_command":
            cmd = args["command"]
            res = subprocess.run(
                cmd,
                shell=True,
                cwd=REPO_ROOT,
                capture_output=True,
                text=True,
                timeout=60,
            )
            out = res.stdout.strip()
            err = res.stderr.strip()
            combined = ""
            if out:
                combined += out
            if err:
                combined += ("\n[STDERR]\n" + err if combined else err)
            return combined or "(Command completed with no output)"

        return f"Unknown tool: {name}"

    except Exception as exc:
        return f"Tool execution error: {exc}"


class InteractiveAgentHarness:
    """Stateful agent harness with autonomous Bedrock tool loop."""

    def __init__(self, model_id: str = DEFAULT_MODEL) -> None:
        self.model_id = model_id
        self.system_prompt = get_system_prompt()
        self.conversation_history: List[Dict[str, Any]] = []
        self.total_input_tokens = 0
        self.total_output_tokens = 0

    def set_model(self, model_identifier: str) -> str:
        if model_identifier in AVAILABLE_MODELS:
            self.model_id = AVAILABLE_MODELS[model_identifier][0]
        else:
            self.model_id = model_identifier
        return self.model_id

    def chat_loop(self, user_prompt: str, max_turns: int = 10) -> str:
        """Run multi-step Bedrock Converse agent loop with tool calls."""
        import boto3
        from backend.app.aws_clients import get_aws_region, _has_bedrock_auth

        if not _has_bedrock_auth():
            return "Error: Bedrock credentials (AWS_BEARER_TOKEN_BEDROCK or IAM keys) not found in .env."

        client = boto3.client("bedrock-runtime", region_name=get_aws_region())

        # Append user message
        self.conversation_history.append({
            "role": "user",
            "content": [{"text": user_prompt}]
        })

        for loop_idx in range(max_turns):
            try:
                response = client.converse(
                    modelId=self.model_id,
                    system=[{"text": self.system_prompt}],
                    messages=self.conversation_history,
                    inferenceConfig={"maxTokens": 4096},
                    toolConfig={"tools": BEDROCK_TOOLS},
                )
            except Exception as exc:
                err_str = str(exc)
                if "AccessDeniedException" in err_str and self.model_id != DEFAULT_MODEL:
                    print(f"\n⚠️  {self.model_id} access restricted. Falling back to {DEFAULT_MODEL}...\n")
                    self.model_id = DEFAULT_MODEL
                    response = client.converse(
                        modelId=self.model_id,
                        system=[{"text": self.system_prompt}],
                        messages=self.conversation_history,
                        inferenceConfig={"maxTokens": 4096},
                        toolConfig={"tools": BEDROCK_TOOLS},
                    )
                else:
                    return f"Bedrock invocation error: {exc}"

            usage = response.get("usage", {})
            self.total_input_tokens += int(usage.get("inputTokens", 0))
            self.total_output_tokens += int(usage.get("outputTokens", 0))

            output_msg = response["output"]["message"]
            self.conversation_history.append(output_msg)

            contents = output_msg.get("content", [])
            tool_requests = [c["toolUse"] for c in contents if "toolUse" in c]

            # If no tool calls, return final text
            if not tool_requests:
                text_blocks = [c["text"] for c in contents if "text" in c]
                return "\n".join(text_blocks).strip()

            # Execute tool requests
            tool_result_contents = []
            for t_use in tool_requests:
                t_id = t_use["toolUseId"]
                t_name = t_use["name"]
                t_input = t_use.get("input", {})
                print(f" \033[1;34m⚡ Calling Tool:\033[0m \033[1;33m{t_name}\033[0m({json.dumps(t_input)[:100]}...)")
                
                t_out = execute_tool(t_name, t_input)
                preview = t_out.replace("\n", " ")[:120]
                print(f"   \033[2m↳ Result: {preview}...\033[0m")

                tool_result_contents.append({
                    "toolResult": {
                        "toolUseId": t_id,
                        "content": [{"text": t_out}],
                    }
                })

            # Feed tool results back into conversation
            self.conversation_history.append({
                "role": "user",
                "content": tool_result_contents,
            })

        return "Agent reached maximum tool-use steps for this request."


def print_welcome(harness: InteractiveAgentHarness) -> None:
    print("\n" + "=" * 76)
    print(" 🚀 Amazon Bedrock AgentCore Interactive Coding Agent Prompt Window")
    print("=" * 76)
    print(f" 📂 Working Directory : {REPO_ROOT}")
    print(f" 🧠 Active Model      : \033[1;32m{harness.model_id}\033[0m")
    print("-" * 76)
    print(" 🛠  Harness Commands:")
    print("    /model <1-5 or ID> : Switch active model")
    print("    /run <command>     : Direct bash command execution")
    print("    /clear             : Reset conversation memory")
    print("    /status            : View token usage and active settings")
    print("    /help              : Show this welcome banner")
    print("    exit / quit        : Close prompt window")
    print("=" * 76 + "\n")


def run_prompt_window(initial_model: str = DEFAULT_MODEL) -> None:
    harness = InteractiveAgentHarness(model_id=initial_model)
    print_welcome(harness)

    while True:
        try:
            short_model = harness.model_id.split(".")[-1]
            prompt_label = f"\033[1;36m(agentcore:{short_model})\033[0m \033[1;32m{REPO_ROOT.name}\033[0m $ "
            user_input = input(prompt_label).strip()

            if not user_input:
                continue

            if user_input.lower() in ("exit", "quit", "q"):
                print("\nGoodbye! AgentCore session closed.\n")
                break

            if user_input.startswith("/help"):
                print_welcome(harness)
                continue

            if user_input.startswith("/status"):
                print("\n" + "=" * 60)
                print(f" • Repository: {REPO_ROOT}")
                print(f" • Active Model: {harness.model_id}")
                print(f" • Conversation Turns: {len(harness.conversation_history)}")
                print(f" • Tokens Used: In={harness.total_input_tokens}, Out={harness.total_output_tokens}")
                print("=" * 60 + "\n")
                continue

            if user_input.startswith("/clear"):
                harness.conversation_history.clear()
                print("\n🧹 Conversation memory cleared.\n")
                continue

            if user_input.startswith("/model"):
                parts = user_input.split(maxsplit=1)
                if len(parts) > 1:
                    new_m = harness.set_model(parts[1].strip())
                    print(f"\n🔄 Switched active model to: \033[1;33m{new_m}\033[0m\n")
                else:
                    print("\nSelect a model number or ID:")
                    for k, (m_id, desc) in AVAILABLE_MODELS.items():
                        print(f"  [{k}] {desc}")
                    print()
                continue

            if user_input.startswith("/run "):
                cmd = user_input[5:].strip()
                out = execute_tool("execute_command", {"command": cmd})
                print(f"\n{out}\n")
                continue

            # Run agent loop
            print("\n⏳ Agent thinking and executing...\n")
            t0 = time.perf_counter()
            response = harness.chat_loop(user_input)
            elapsed = round(time.perf_counter() - t0, 2)

            print(f"\n\033[1;37m{response}\033[0m")
            print(f"\n\033[2m[Latency: {elapsed}s | Model: {harness.model_id}]\033[0m\n")

        except (KeyboardInterrupt, EOFError):
            print("\n\nSession terminated by user.")
            break


def main() -> None:
    parser = argparse.ArgumentParser(description="Bedrock AgentCore Interactive Agent Prompt Window")
    parser.add_argument("query", nargs="*", help="Optional single prompt query")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Model ID or number")
    args = parser.parse_args()

    if args.query:
        query_text = " ".join(args.query)
        harness = InteractiveAgentHarness(model_id=args.model)
        resp = harness.chat_loop(query_text)
        print(resp)
    else:
        run_prompt_window(initial_model=args.model)


if __name__ == "__main__":
    main()
