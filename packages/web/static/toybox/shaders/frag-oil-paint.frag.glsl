// TOYBOX FRAG — oil-paint (Kuwahara painterly filter, SHADERTOY single-pass, scene input)
//
// Turns the layers below (iChannel0) into flat, painterly brush patches: each
// pixel takes the average colour of whichever of its four neighbouring
// squares is calmest, so edges stay crisp while detail melts into strokes.
//
// === LICENSE / PROVENANCE ===
// Ported from Acerola's (Garrett Gunnell) Unity post-processing collection,
// "Assets/Kuwahara Filter/Kuwahara.shader", MIT License:
//   https://github.com/GarrettGunnell/Post-Processing
//   "MIT License / Copyright (c) 2022 Garrett Gunnell" (full terms below).
//
// What TOYBOX changed: HLSL → GLSL ES 3.00 in the Shadertoy mainImage form
// reading iChannel0; kept the fixed-size branch only (dropped the animated
// kernel and its hash); the kernel size is the `size` fader, the sample
// spacing is a new `spread` fader (bigger strokes for the same cost), and a
// new `amount` fader mixes back toward the untouched picture.
//
// Manifest: shadertoy:true, input:scene (FRAG). Params:
//   size   — brush size (kernel radius in samples, 1..6)
//   spread — spacing between samples (1 = every pixel)
//   amount — 0 = untouched picture, 1 = fully painted
//
// ---- original licence ----
// MIT License
//
// Copyright (c) 2022 Garrett Gunnell
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

float luminance(vec3 color) {
    return dot(color, vec3(0.299, 0.587, 0.114));
}

// Returns avg color in .rgb, std in .a
vec4 SampleQuadrant(vec2 uv, vec2 texel, int x1, int x2, int y1, int y2, float n) {
    float luminance_sum = 0.0;
    float luminance_sum2 = 0.0;
    vec3 col_sum = vec3(0.0);

    for (int x = x1; x <= x2; ++x) {
        for (int y = y1; y <= y2; ++y) {
            vec3 smp = texture(iChannel0, uv + vec2(float(x), float(y)) * texel).rgb;
            float l = luminance(smp);
            luminance_sum += l;
            luminance_sum2 += l * l;
            col_sum += clamp(smp, 0.0, 1.0);
        }
    }

    float mean = luminance_sum / n;
    float std = abs(luminance_sum2 / n - mean * mean);

    return vec4(col_sum / n, std);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec2 uv = fragCoord / iResolution.xy;
    vec2 texel = max(spread, 1.0) / iResolution.xy;
    int k = int(clamp(floor(size + 0.5), 1.0, 6.0));

    float windowSize = 2.0 * float(k) + 1.0;
    int quadrantSize = int(ceil(windowSize / 2.0));
    float numSamples = float(quadrantSize * quadrantSize);

    vec4 q1 = SampleQuadrant(uv, texel, -k, 0, -k, 0, numSamples);
    vec4 q2 = SampleQuadrant(uv, texel, 0, k, -k, 0, numSamples);
    vec4 q3 = SampleQuadrant(uv, texel, 0, k, 0, k, numSamples);
    vec4 q4 = SampleQuadrant(uv, texel, -k, 0, 0, k, numSamples);

    float minstd = min(q1.a, min(q2.a, min(q3.a, q4.a)));
    vec4 q = vec4(equal(vec4(q1.a, q2.a, q3.a, q4.a), vec4(minstd)));

    vec3 painted;
    if (dot(q, vec4(1.0)) > 1.0)
        painted = clamp((q1.rgb + q2.rgb + q3.rgb + q4.rgb) / 4.0, 0.0, 1.0);
    else
        painted = clamp(q1.rgb * q.x + q2.rgb * q.y + q3.rgb * q.z + q4.rgb * q.w, 0.0, 1.0);

    vec3 original = texture(iChannel0, uv).rgb;
    fragColor = vec4(mix(original, painted, clamp(amount, 0.0, 1.0)), 1.0);
}
