"""Regenerate proposed-architecture.svg using AWS Architecture Icons Q3 2026.
Icons are embedded in the SVG; no network or AWS access is needed.
"""
from pathlib import Path
from html import escape
import base64

HERE = Path(__file__).parent
OUT = HERE / 'proposed-architecture.svg'
ICON = HERE / 'architecture-icons'
W, H = 1700, 1110
parts = ['''<svg xmlns="http://www.w3.org/2000/svg" width="1700" height="1110" viewBox="0 0 1700 1110"><title>Lenskart Day-Zero Close — proposed AWS architecture</title><desc>Target private hosted review flow, status distinction, organization security boundary and blocked payment release.</desc><defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#52657c"/></marker><style>text{font-family:Inter,Arial,sans-serif;fill:#14253b}.small{font-size:16px}.tiny{font-size:13px}.head{font-size:24px;font-weight:700}.title{font-size:34px;font-weight:750}.muted{fill:#52657c}.flow{fill:none;stroke:#52657c;stroke-width:2.5;marker-end:url(#arr)}.dash{stroke-dasharray:7 6}.blocked{stroke:#be3540;stroke-width:3}.card{fill:#fff;stroke:#c9d4df;stroke-width:1.5}.box{fill:#f8fbfe;stroke:#90a9c0;stroke-width:1.8}.proposed{stroke-dasharray:8 6}.pill{font-size:12px;font-weight:700;letter-spacing:.6px}</style></defs><rect width="100%" height="100%" fill="#f2f6fa"/>''']
def rect(x,y,w,h,cls='card',rx=16,fill=None,stroke=None):
    parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" class="{cls}"'+(f' fill="{fill}"' if fill else '')+(f' stroke="{stroke}"' if stroke else '')+'/>')
def txt(x,y,s,cls='small',anchor='start'):
    parts.append(f'<text x="{x}" y="{y}" class="{cls}" text-anchor="{anchor}">{escape(s)}</text>')
def line(x1,y1,x2,y2,cls='flow'):
    parts.append(f'<path d="M{x1} {y1} L{x2} {y2}" class="{cls}"/>')
def icon(name,x,y,size=45):
    raw=(ICON / (name+'.svg')).read_bytes()
    uri=base64.b64encode(raw).decode()
    parts.append(f'<image x="{x}" y="{y}" width="{size}" height="{size}" href="data:image/svg+xml;base64,{uri}"/>')
def node(x,y,w,h,service,name,detail,status='TARGET'):
    rect(x,y,w,h,'card' if status=='REPORTED' else 'card proposed')
    icon(service,x+15,y+16,48)
    txt(x+76,y+35,name,'small', 'start')
    txt(x+76,y+58,detail,'tiny muted')
    txt(x+w-13,y+20,status,'pill muted','end')

txt(48,55,'Lenskart Day-Zero Close','title')
txt(48,83,'Ideal AWS architecture for private invoice review • 19 Dec 2026 evidence baseline','small muted')
rect(1210,31,440,72,'card',12)
txt(1230,57,'STATUS KEY','pill')
parts.append('<path d="M1230 76h52" stroke="#90a9c0" stroke-width="2"/>')
txt(1290,81,'reported / inspect','tiny')
parts.append('<path d="M1434 76h52" stroke="#90a9c0" stroke-width="2" stroke-dasharray="8 6"/>')
txt(1493,81,'target / verify','tiny')

# Outer boundary and top flow
rect(42,120,1615,806,'box',22)
txt(65,153,'ORGANIZATION AWS ACCOUNT • us-east-1 • permissions boundary and approved roles remain in force','small')
rect(65,178,560,185,'box proposed')
txt(88,207,'USER + HOSTED WEB TIER','pill')
node(86,224,240,112,'Amazon-Cognito','Amazon Cognito','OIDC / PKCE' )
node(354,224,246,112,'AWS-Amplify','AWS Amplify','Next.js same-origin API')
line(326,279,354,279)
rect(658,178,970,185,'box proposed')
txt(682,207,'PRIVATE VPC • TWO AZs • NO PUBLIC TASK IP • INTERNAL TLS','pill')
node(686,224,260,112,'Amazon-Virtual-Private-Cloud','Runtime connector','Amplify Gen 3 outbound only')
node(972,224,255,112,'Elastic-Load-Balancing','Internal ALB','Private DNS + HTTPS 443')
node(1253,224,345,112,'Amazon-Elastic-Container-Service','Amazon ECS Fargate','FastAPI review API • port 8000')
line(600,279,686,279); line(946,279,972,279); line(1227,279,1253,279)
# Flow labels omitted to keep connections clear at presentation scale

# Core processing
rect(65,391,1535,315,'box proposed')
txt(88,377,'REVIEW AND DATA PLANE • target integration after access and security verification','pill')
node(89,458,255,117,'Amazon-Simple-Storage-Service','Amazon S3','Private, versioned reads','REPORTED')
node(372,458,265,117,'Amazon-DynamoDB','Amazon DynamoDB','Review and audit state','REPORTED')
node(665,458,274,117,'Amazon-Bedrock','Amazon Bedrock','Extraction + guard checks','REPORTED')
node(967,458,263,117,'AWS-Secrets-Manager','Secrets Manager','Connector secrets')
node(1258,458,314,117,'Amazon-CloudWatch','Amazon CloudWatch','Logs, metrics, alerts')
line(1418,336,1418,388); line(1418,388,217,388); line(217,388,217,458)
line(1418,388,505,388); line(505,388,505,458)
line(1418,388,802,388); line(802,388,802,458)
line(1418,388,1098,388); line(1098,388,1098,458)
line(1418,388,1418,458)
rect(88,602,1485,77,'card',12)
txt(111,628,'FastAPI policy gates','small')
txt(111,651,'JWT + entity grant → parse/OCR → PO–GRN–invoice checks → deterministic holds → human review → simulated batch JSON','small muted')

# Payment block
rect(65,734,1000,158,'card',16)
txt(89,765,'HUMAN DECISION BOUNDARY','pill')
txt(89,796,'Finance Controller / Group CFO only: explicit sign-off for eligible items','small')
txt(89,823,'Target: persist decision + audit event; independent security acceptance required','small muted')
txt(89,850,'Current local demo: in-memory approval and downloadable simulation JSON','small muted')
rect(1094,734,506,158,'card',16)
txt(1119,765,'PAYMENT / ERP WRITE BLOCK','pill')
txt(1119,798,'No payment rail, bank instruction, GL post,','small')
txt(1119,824,'or Dynamics 365 write from this architecture.','small')
parts.append('<path d="M1065 812 L1092 812" class="blocked"/><path d="M1076 795 L1076 829" class="blocked"/>')
txt(1119,859,'Separate finance approval + control design required','tiny muted')

# external source and footer
rect(42,957,780,105,'card',16)
txt(67,988,'EXTERNAL SOURCES / ASSUMPTIONS','pill')
txt(67,1017,'Dynamics 365 PO, GRN, vendor master: read-only adapter proposed.','small')
txt(67,1043,'Approved synthetic B2B files: staged exact-version S3 reads.','small')
rect(848,957,809,105,'card',16)
txt(873,988,'WHAT IS VERIFIED TODAY','pill')
txt(873,1017,'Local Next.js + FastAPI demo, fixture checks, simulation output.','small')
txt(873,1043,'Provisioned resources are not proof of a working hosted flow.','small')
txt(49,1090,'AWS service artwork: official AWS Architecture Icons, Q3 2026. Solid cards = reported resource; dashed cards = target configuration / integration.','tiny muted')
parts.append('</svg>')
OUT.write_text(''.join(parts))
print(OUT)
