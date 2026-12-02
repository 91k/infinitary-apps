// An App Store picture as Apple accepts it: an opaque PNG with no alpha channel, the same size and colours
// (scripts/app-store-pictures.ts; docs/ios.md, "The pictures"). Apple refuses a store picture with an alpha channel
// even when every pixel is opaque, and a pixel that is not opaque has no right colour to keep, so it refuses those.
//
//   xcrun swift scripts/app-store-opaque.swift <source.png> <out.png>
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func refuse(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { refuse("Name the source picture and the picture to write") }
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: arguments[1]) as CFURL, nil),
  let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { refuse("\(arguments[1]) is not a picture") }
let (width, height) = (image.width, image.height)
// Drawn in its own colour space, pixel for pixel, a picture keeps its colours.
let space = image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!

// Unpremultiplied alpha is not a context format; premultiplied alpha still reads 255 only where a pixel is opaque.
guard let reading = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
  space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
else { refuse("The picture's colour space cannot be read") }
reading.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
let pixels = reading.data!.bindMemory(to: UInt8.self, capacity: width * height * 4)
for index in 0..<(width * height) where pixels[index * 4 + 3] != 255 {
  refuse("The picture is not opaque at \(index % width), \(index / width)")
}

guard let opaque = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
  space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
else { refuse("The picture's colour space cannot be written") }
opaque.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
guard let made = opaque.makeImage(),
  let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: arguments[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)
else { refuse("\(arguments[2]) cannot be written") }
CGImageDestinationAddImage(out, made, nil)
guard CGImageDestinationFinalize(out) else { refuse("\(arguments[2]) was not written") }
