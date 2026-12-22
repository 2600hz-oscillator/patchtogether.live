// TOYBOX FRAG — ink (ink-outline drawing, SHADERTOY single-pass, scene input)
//
// Outlines the layers below (iChannel0) in ink: edges are found as the
// difference between a wide and a narrow blur, and inked in black over the
// picture, which can be washed out toward paper for a pen-drawing look.
//
// === LICENSE / PROVENANCE ===
// Ported from glfx.js by Evan Wallace, src/filters/fun/ink.js, MIT License:
//   https://github.com/evanw/glfx.js
//   "Copyright (C) 2011 by Evan Wallace" (full terms below).
//
// What TOYBOX changed: WebGL1 → GLSL ES 3.00 in the Shadertoy mainImage form
// reading iChannel0 (`sample` renamed — it is reserved in ES 3.00); the
// strength^5 curve glfx.js applied in JavaScript is applied in the shader;
// a new `spread` fader widens the sample spacing so edges read at the
// engine's full resolution, and a new `wash` fader fades the colours toward
// paper under the ink.
//
// Manifest: shadertoy:true, input:scene (FRAG). Params:
//   strength — how much ink (0 = none)
//   spread   — width of the inked edges
//   wash     — 0 = full colour under the ink, 1 = plain paper
//
// ---- original licence ----
// Copyright (C) 2011 by Evan Wallace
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

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec2 texCoord = fragCoord / iResolution.xy;
    float px = max(spread, 0.5);
    vec2 dx = vec2(px / iResolution.x, 0.0);
    vec2 dy = vec2(0.0, px / iResolution.y);
    vec4 color = texture(iChannel0, texCoord);
    float bigTotal = 0.0;
    float smallTotal = 0.0;
    vec3 bigAverage = vec3(0.0);
    vec3 smallAverage = vec3(0.0);
    for (float x = -2.0; x <= 2.0; x += 1.0) {
        for (float y = -2.0; y <= 2.0; y += 1.0) {
            vec3 smp = texture(iChannel0, texCoord + dx * x + dy * y).rgb;
            bigAverage += smp;
            bigTotal += 1.0;
            if (abs(x) + abs(y) < 2.0) {
                smallAverage += smp;
                smallTotal += 1.0;
            }
        }
    }
    vec3 edge = max(vec3(0.0), bigAverage / bigTotal - smallAverage / smallTotal);
    float s = clamp(strength, 0.0, 1.0);
    float s5 = s * s * s * s * s;

    // TOYBOX: wash the colours toward a warm paper tone (keeps a little shading).
    float luma = dot(color.rgb, vec3(0.299, 0.587, 0.114));
    vec3 paper = vec3(0.96, 0.93, 0.86) * (0.8 + 0.2 * luma);
    vec3 base = mix(color.rgb, paper, clamp(wash, 0.0, 1.0));

    fragColor = vec4(clamp(base - dot(edge, edge) * s5 * 100000.0, 0.0, 1.0), 1.0);
}
