// macOS on-device text recognition. Input and output travel only over pipes.
import Foundation
import Vision

let data = FileHandle.standardInput.readDataToEndOfFile()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
do {
    try VNImageRequestHandler(data: data, options: [:]).perform([request])
    let observations = (request.results ?? []).sorted {
        $0.boundingBox.midY > $1.boundingBox.midY
    }
    var lines: [[VNRecognizedTextObservation]] = []
    for item in observations {
        if let last = lines.last?.first, abs(last.boundingBox.midY - item.boundingBox.midY) < last.boundingBox.height * 0.55 {
            lines[lines.count - 1].append(item)
        } else {
            lines.append([item])
        }
    }
    for line in lines {
        let words = line.sorted { $0.boundingBox.minX < $1.boundingBox.minX }
        print(words.compactMap { $0.topCandidates(1).first?.string }.joined(separator: " "))
    }
} catch {
    exit(1)
}
