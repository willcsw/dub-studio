// Draws the 1024×1024 app icon: an indigo square with a white waveform.
// Usage: swift ios/scripts/make-app-icon.swift ios/DubStudio/Assets.xcassets/AppIcon.appiconset/AppIcon.png
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "AppIcon.png")

// Opaque (App Store icons may not have an alpha channel).
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!

// Indigo (#4F46E5, the app's accent) with a slightly darker bottom.
let top = CGColor(srgbRed: 0x4f / 255, green: 0x46 / 255, blue: 0xe5 / 255, alpha: 1)
let bottom = CGColor(srgbRed: 0x37 / 255, green: 0x30 / 255, blue: 0xa3 / 255, alpha: 1)
let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [bottom, top] as CFArray, locations: [0, 1])!
ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: 0), end: CGPoint(x: 0, y: size), options: [])

// A symmetric waveform: rounded bars centred vertically.
let heights: [CGFloat] = [0.16, 0.30, 0.48, 0.66, 0.42, 0.56, 0.34, 0.20]
let barWidth: CGFloat = 64
let gap: CGFloat = 40
let total = CGFloat(heights.count) * barWidth + CGFloat(heights.count - 1) * gap
var x = (CGFloat(size) - total) / 2
ctx.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
for h in heights {
    let height = h * CGFloat(size)
    let rect = CGRect(x: x, y: (CGFloat(size) - height) / 2, width: barWidth, height: height)
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: barWidth / 2, cornerHeight: barWidth / 2, transform: nil))
    ctx.fillPath()
    x += barWidth + gap
}

let image = ctx.makeImage()!
let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dest, image, nil)
guard CGImageDestinationFinalize(dest) else { fatalError("couldn't write \(out.path)") }
print("wrote \(out.path)")
