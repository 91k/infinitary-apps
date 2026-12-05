// What a PNG holds, read raw and with no colour conversion, for tests/app-store-pictures.test.ts: its size, whether
// it has an alpha channel, the SHA-256 of its colour bytes in row order (three a pixel), and the colour at each
// x,y named after the path.
//
//   xcrun swift tests/fixtures/app-store/png-pixels.swift <picture.png> [x,y ...]
import CoreGraphics
import CryptoKit
import Foundation
import ImageIO

let arguments = CommandLine.arguments
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: arguments[1]) as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil), image.bitsPerComponent == 8,
  let bytes = image.dataProvider?.data as Data?
else { exit(1) }
let alpha = ![.none, .noneSkipLast, .noneSkipFirst].contains(image.alphaInfo)
let step = image.bitsPerPixel / 8
let first = [.first, .premultipliedFirst, .noneSkipFirst].contains(image.alphaInfo) ? 1 : 0
func colour(_ x: Int, _ y: Int) -> [UInt8] {
  let at = y * image.bytesPerRow + x * step + first
  return [bytes[at], bytes[at + 1], bytes[at + 2]]
}
var colours = Data(capacity: image.width * image.height * 3)
for y in 0..<image.height { for x in 0..<image.width { colours.append(contentsOf: colour(x, y)) } }
var answer: [String: Any] = [
  "width": image.width, "height": image.height, "alpha": alpha,
  "colours": SHA256.hash(data: colours).map { String(format: "%02x", $0) }.joined(),
]
for point in arguments.dropFirst(2) {
  let xy = point.split(separator: ",").compactMap { Int($0) }
  answer[point] = colour(xy[0], xy[1]).map(Int.init)
}
print(String(data: try! JSONSerialization.data(withJSONObject: answer, options: [.sortedKeys]), encoding: .utf8)!)
