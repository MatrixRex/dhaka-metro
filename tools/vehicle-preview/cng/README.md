# Dhaka CNG

Open `cng-registered.blend` for the revised model. The original `cng.blend` had unsaved edits open in Blender and was left alone. The new file packs the same `cng.png` atlas embedded in each GLB.

From the repository root in PowerShell, with Python on PATH and NumPy, OpenCV and SciPy installed, run

```powershell
& 'C:\Program Files\Blender Foundation\Blender 5.2\blender.exe' --background --factory-startup --python-exit-code 1 --python tools/vehicle-preview/cng/build.py -- render
```

Omit `-- render` to skip Cycles stills. The build regenerates the UVs, calibration, atlas, Blender source and three files in `public/vehicles`. Each GLB uses one material and one rigidly skinned primitive. The ground origin is under the rear axle, with +Z forward in Three.js. Spin `Wheel_F`, `Wheel_L` and `Wheel_R` about local X.

## Reading the checks

The build saves renders and diagnostics under `Docs/Features/vehicles/previews/cng/`. The `seams` folder contains 2× camera crops. The `align` folder includes original full silhouettes, paired shell outlines, wheel alignment, paint statistics and edge errors.

The drawings disagree on the wheelbase, wheel heights, roof contour and overhangs. The orthographic registration uses a thin-plate spline constrained by the traced perimeter and internal landmarks. The errors measure the fit to that trace. They exclude thin attachments, mirrors, wheel assemblies and the front guard. The axle check independently scales the wheel references to the 457 mm tyre diameter and 2 m wheelbase.

The UVs unroll from the nose around each flank to the rear centre. Colour comes from a visibility-tested, angle-weighted bake over the LOD0 triangles. Both sides use the same gate reference. Wire rows at the grille turn, the window blackout, the hem and the wheel bead use surface coordinates to reconcile conflicting details. The smaller LODs share the atlas and simplify the geometry.
