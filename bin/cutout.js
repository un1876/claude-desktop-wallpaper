// Cuts the main subject out of a photo with macOS's Vision framework (the same "lift subject" as Photos)
// and saves it as a PNG with a transparent background, cropped to the subject.
//
// Run with: osascript -l JavaScript cutout.js <photo> <out.png>
// Needs macOS 14 or later. Prints "ok" on success; throws (a non-zero exit) when there is no subject.
ObjC.import('Vision')
ObjC.import('CoreImage')
ObjC.import('Foundation')
ObjC.import('CoreGraphics')

function run(argv) {
  if (argv.length < 2) throw new Error('usage: cutout.js <photo> <out.png>')
  if (typeof $.VNGenerateForegroundInstanceMaskRequest === 'undefined') throw new Error('Cutting out needs macOS 14 or later.')
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $({}))
  const request = $.VNGenerateForegroundInstanceMaskRequest.alloc.init
  const err = Ref()
  if (!handler.performRequestsError($([request]), err)) throw new Error('The photo could not be read.')
  const results = request.results
  if (!results || results.count === 0) throw new Error('No subject was found in that photo.')
  const found = results.objectAtIndex(0)
  // every subject found, on a transparent ground, cropped to them
  const buffer = found.generateMaskedImageOfInstancesFromRequestHandlerCroppedToInstancesExtentError(found.allInstances, handler, true, err)
  if (!buffer) throw new Error('The subject could not be cut out.')
  const image = $.CIImage.imageWithCVPixelBuffer(buffer)
  const context = $.CIContext.contextWithOptions($({}))
  const saved = context.writePNGRepresentationOfImageToURLFormatColorSpaceOptionsError(image, $.NSURL.fileURLWithPath(argv[1]), $.kCIFormatRGBA8, $.CGColorSpaceCreateWithName($.kCGColorSpaceSRGB), $({}), err)
  if (!saved) throw new Error('The cut-out could not be saved.')
  return 'ok'
}
