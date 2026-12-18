# Lossless WebP of the foliage atlas. The browser's own encoder rounds colours through
# premultiplied alpha, so this uses Pillow, which keeps every texel as it was.
import sys
from PIL import Image

Image.open(sys.argv[1]).save(sys.argv[2], 'WEBP', lossless=True, exact=True, quality=100, method=6)
