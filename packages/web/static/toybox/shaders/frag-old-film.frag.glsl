// TOYBOX FRAG — old-film (sepia, grain, scratches, vignette; SHADERTOY single-pass, scene input)
//
// Makes the layers below (iChannel0) look like worn film stock: sepia tone,
// flickering grain, vertical scratches that jump every frame, and a dark
// vignette.
//
// === LICENSE / PROVENANCE ===
// Ported from PixiJS Filters, src/old-film/old-film.frag (OldFilmFilter),
// MIT License:
//   https://github.com/pixijs/filters
//   "Copyright (c) 2013-2025 Mathew Groves, Chad Engler" (full terms below).
//
// What TOYBOX changed: the Pixi uniforms became the Shadertoy mainImage form
// reading iChannel0. sepia → `sepia`, noise → `grain`, scratchDensity →
// `scratches` faders; the other Pixi options are fixed at the filter's
// defaults (noiseSize 1, scratch 0.5, scratchWidth 1, vignetting 0.3/1/0.3).
// Pixi feeds a fresh random `seed` each frame from JavaScript; here it is a
// hash of the frame number at 24 frames a second, so a frozen time gives a
// fixed frame. Pixel/dimension inputs map to the full engine frame.
//
// Manifest: shadertoy:true, input:scene (FRAG). Params:
//   sepia     — 0 = original colours, 1 = full sepia
//   grain     — film grain amount
//   scratches — how often scratches appear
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

const float SQRT_2 = 1.414213;
const vec3 SEPIA_RGB = vec3(112.0 / 255.0, 66.0 / 255.0, 20.0 / 255.0);

// Fixed Pixi defaults for the options that are not faders.
const float NOISE_SIZE = 1.0;
const vec3 SCRATCH = vec3(0.5, 0.0, 1.0); // [scratch, (density: fader), width]
const vec3 VIGNETTING = vec3(0.3, 1.0, 0.3);

float rand(vec2 co) {
    return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
}

vec3 Overlay(vec3 src, vec3 dst)
{
    // if (dst <= 0.5) then: 2 * src * dst
    // if (dst > 0.5) then: 1 - 2 * (1 - dst) * (1 - src)
    return vec3((dst.x <= 0.5) ? (2.0 * src.x * dst.x) : (1.0 - 2.0 * (1.0 - dst.x) * (1.0 - src.x)),
                (dst.y <= 0.5) ? (2.0 * src.y * dst.y) : (1.0 - 2.0 * (1.0 - dst.y) * (1.0 - src.y)),
                (dst.z <= 0.5) ? (2.0 * src.z * dst.z) : (1.0 - 2.0 * (1.0 - dst.z) * (1.0 - src.z)));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 vTextureCoord = fragCoord / iResolution.xy;
    vec2 uDimensions = iResolution.xy;
    // TOYBOX: per-frame seed (Pixi passes Math.random() each frame).
    float uSeed = rand(vec2(floor(iTime * 24.0), 17.0));

    vec4 finalColor = texture(iChannel0, vTextureCoord);
    vec3 color = finalColor.rgb;

    if (sepia > 0.0)
    {
        float gray = (color.x + color.y + color.z) / 3.0;
        vec3 grayscale = vec3(gray);

        color = Overlay(SEPIA_RGB, grayscale);

        color = grayscale + sepia * (color - grayscale);
    }

    vec2 coord = vTextureCoord;

    float vignette = VIGNETTING[0];
    float vignetteAlpha = VIGNETTING[1];
    float vignetteBlur = VIGNETTING[2];

    if (vignette > 0.0)
    {
        float outter = SQRT_2 - vignette * SQRT_2;
        vec2 dir = vec2(vec2(0.5, 0.5) - coord);
        dir.y *= uDimensions.y / uDimensions.x;
        float darker = clamp((outter - length(dir) * SQRT_2) / ( 0.00001 + vignetteBlur * SQRT_2), 0.0, 1.0);
        color.rgb *= darker + (1.0 - darker) * (1.0 - vignetteAlpha);
    }

    float scratch = SCRATCH[0];
    float scratchDensity = scratches;
    float scratchWidth = SCRATCH[2];

    if (scratchDensity > uSeed && scratch != 0.0)
    {
        float phase = uSeed * 256.0;
        float s = mod(floor(phase), 2.0);
        float dist = 1.0 / scratchDensity;
        float d = distance(coord, vec2(uSeed * dist, abs(s - uSeed * dist)));
        if (d < uSeed * 0.6 + 0.4)
        {
            highp float period = scratchDensity * 10.0;

            float xx = coord.x * period + phase;
            float aa = abs(mod(xx, 0.5) * 4.0);
            float bb = mod(floor(xx / 0.5), 2.0);
            float yy = (1.0 - bb) * aa + bb * (2.0 - aa);

            float kk = 2.0 * period;
            float dw = scratchWidth / uDimensions.x * (0.75 + uSeed);
            float dh = dw * kk;

            float tine = (yy - (2.0 - dh));

            if (tine > 0.0) {
                float _sign = sign(scratch);

                tine = s * tine / period + scratch + 0.1;
                tine = clamp(tine + 1.0, 0.5 + _sign * 0.5, 1.5 + _sign * 0.5);

                color.rgb *= tine;
            }
        }
    }

    float noise = grain;
    float noiseSize = NOISE_SIZE;

    if (noise > 0.0 && noiseSize > 0.0)
    {
        vec2 pixelCoord = vTextureCoord.xy * uDimensions.xy;
        pixelCoord.x = floor(pixelCoord.x / noiseSize);
        pixelCoord.y = floor(pixelCoord.y / noiseSize);
        float _noise = rand(pixelCoord * noiseSize * uSeed) - 0.5;
        color += _noise * noise;
    }

    fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
