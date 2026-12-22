// TOYBOX FRAG — reflection (rippling water mirror, SHADERTOY single-pass, scene input)
//
// Mirrors the top of the layers below (iChannel0) into the bottom as if on
// water, with ripples that grow toward the viewer.
//
// === LICENSE / PROVENANCE ===
// Ported from PixiJS Filters, src/reflection/reflection.frag
// (ReflectionFilter), MIT License:
//   https://github.com/pixijs/filters
//   "Copyright (c) 2013-2025 Mathew Groves, Chad Engler" (full terms below).
//
// What TOYBOX changed: the Pixi uniforms became the Shadertoy mainImage form
// reading iChannel0. Pixi's texture coordinates run top-down, so the filter
// works in a flipped `vTextureCoord` and flips back to sample GL's bottom-up
// texture. boundary → `horizon`, amplitude end → `waves`, and the time Pixi
// advances from JavaScript is iTime scaled by `speed`. The other options are
// fixed at the filter's defaults (mirror on, amplitude starts at 0, wavelength
// 30 → 100 px, alpha 1 → 1). Pixel/dimension inputs map to the full frame.
//
// Manifest: shadertoy:true, input:scene (FRAG). Params:
//   horizon — where the water starts (fraction down from the top)
//   waves   — ripple size nearest the viewer, in pixels
//   speed   — ripple speed
//
// ---- original licence ----
// The MIT License
//
// Copyright (c) 2013-2025 Mathew Groves, Chad Engler
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Fixed Pixi defaults for the options that are not faders.
const float uMirror = 1.0;
const vec2 uWavelength = vec2(30.0, 100.0);
const vec2 uAlpha = vec2(1.0, 1.0);

// TOYBOX: sample in Pixi's top-down space.
vec4 sampleTopDown(vec2 tc) {
    return texture(iChannel0, vec2(tc.x, 1.0 - tc.y));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uDimensions = iResolution.xy;
    vec2 uInputSize = iResolution.xy;
    vec4 uInputClamp = vec4(0.0, 0.0, 1.0, 1.0);
    float uBoundary = clamp(horizon, 0.05, 0.95);
    vec2 uAmplitude = vec2(0.0, waves);
    float uTime = iTime * speed * 6.0;

    vec2 vTextureCoord = vec2(fragCoord.x, iResolution.y - fragCoord.y) / iResolution.xy;
    vec2 pixelCoord = vTextureCoord.xy * uInputSize.xy;
    vec2 coord = pixelCoord / uDimensions;

    if (coord.y < uBoundary) {
        fragColor = vec4(sampleTopDown(vTextureCoord).rgb, 1.0);
        return;
    }

    float k = (coord.y - uBoundary) / (1. - uBoundary + 0.0001);
    float areaY = uBoundary * uDimensions.y / uInputSize.y;
    float v = areaY + areaY - vTextureCoord.y;
    float y = uMirror > 0.5 ? v : vTextureCoord.y;

    float _amplitude = ((uAmplitude.y - uAmplitude.x) * k + uAmplitude.x ) / uInputSize.x;
    float _waveLength = ((uWavelength.y - uWavelength.x) * k + uWavelength.x) / uInputSize.y;
    float _alpha = (uAlpha.y - uAlpha.x) * k + uAlpha.x;

    float x = vTextureCoord.x + cos(v * 6.28 / _waveLength - uTime) * _amplitude;
    x = clamp(x, uInputClamp.x, uInputClamp.z);

    vec4 color = sampleTopDown(vec2(x, y));

    // TOYBOX: opaque layer — fold the alpha ramp into the colour.
    fragColor = vec4(color.rgb * _alpha, 1.0);
}
