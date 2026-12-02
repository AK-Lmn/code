// Renders the Flisk Code app icon (1024x1024 PNG): a dark tile with a pink ">_" prompt. Usage: render-icon <out.png>
import AppKit
let S: CGFloat = 1024
let cs = CGColorSpaceCreateDeviceRGB()
let ctx = CGContext(data: nil, width: Int(S), height: Int(S), bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.translateBy(x: 0, y: S); ctx.scaleBy(x: 1, y: -1)
func c(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor { CGColor(red: CGFloat((hex>>16)&255)/255, green: CGFloat((hex>>8)&255)/255, blue: CGFloat(hex&255)/255, alpha: a) }
let inset: CGFloat = 100, side = S - 2*inset
let bg = CGPath(roundedRect: CGRect(x: inset, y: inset, width: side, height: side), cornerWidth: side*0.22, cornerHeight: side*0.22, transform: nil)
ctx.saveGState(); ctx.setShadow(offset: CGSize(width: 0, height: 12), blur: 30, color: c(0, 0.5)); ctx.addPath(bg); ctx.setFillColor(c(0x0b0b12)); ctx.fillPath(); ctx.restoreGState()
ctx.saveGState(); ctx.addPath(bg); ctx.clip()
ctx.drawLinearGradient(CGGradient(colorsSpace: cs, colors: [c(0x1c1c2b), c(0x0b0b12)] as CFArray, locations: [0,1])!, start: CGPoint(x: S/2, y: inset), end: CGPoint(x: S/2, y: S-inset), options: [])
ctx.restoreGState()
ctx.setLineCap(.round); ctx.setLineJoin(.round); ctx.setLineWidth(70); ctx.setStrokeColor(c(0xf472b6))
ctx.saveGState(); ctx.setShadow(offset: CGSize(width: 0, height: 16), blur: 36, color: c(0xf472b6, 0.4))
ctx.move(to: CGPoint(x: 320, y: 360)); ctx.addLine(to: CGPoint(x: 500, y: 512)); ctx.addLine(to: CGPoint(x: 320, y: 664)); ctx.strokePath()
ctx.move(to: CGPoint(x: 560, y: 680)); ctx.addLine(to: CGPoint(x: 720, y: 680)); ctx.strokePath()
ctx.restoreGState()
let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
