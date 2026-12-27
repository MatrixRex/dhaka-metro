# Lossy WebP of the shop atlas. Pillow keeps the colour under transparent texels, which a canvas would not.
import sys
from PIL import Image

# 'lossless' for data maps: lossy WebP halves the colour resolution, which wrecks a normal map
lossless = 'lossless' in sys.argv[3:]
Image.open(sys.argv[1]).save(sys.argv[2], 'WEBP', lossless=lossless, quality=100 if lossless else 88, alpha_quality=100, exact=True, method=6)
