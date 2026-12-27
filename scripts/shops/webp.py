# Lossy WebP of the shop atlas. Pillow keeps the colour under transparent texels, which a canvas would not.
import sys
from PIL import Image

Image.open(sys.argv[1]).save(sys.argv[2], 'WEBP', quality=88, alpha_quality=100, exact=True, method=6)
