// TOYBOX GEN — hex-plasma (glassy hexagon plasma, SHADERTOY single-pass)
//
// A glowing hexagon lens over rippling liquid-glass plasma in teal and steel.
//
// === LICENSE / PROVENANCE ===
// Port of "Hexagon Plasma" by Nemerix, Shadertoy 3fy3z3
// (https://www.shadertoy.com/view/3fy3z3, 26-May-2025). The author's own
// header, kept verbatim below, makes the code available under the MIT
// license; the standard MIT terms follow it here.
//
// What TOYBOX changed: time runs at the `speed` fader and the picture is
// scaled by the `zoom` fader (1 = the original for both).
//
// Manifest: shadertoy:true, input:none (GEN). Params:
//   speed — plasma flow rate
//   zoom  — size of the whole pattern (smaller = closer)
//
// ---- MIT terms (the licence the author names below) ----
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above copyright
// notice and this permission notice shall be included in all copies or
// substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
// THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
// FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
// THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// Shader by Nemerix, 2025-05-26.
// Code made available under the MIT license.

float sqr(float x) { return x*x; }

float hexSdf(in vec2 pos)
{
    return max(max(abs(dot(pos, vec2(0,2))), abs(dot(pos, vec2(1.732,1)))), abs(dot(pos, vec2(1.732,-1))));
}

float smoothSdf(in vec2 pos)
{
    return mix(sqr(hexSdf(pos)), dot(pos, pos), smoothstep(0.8, 1.5, dot(pos, pos)));
}

float sfield(in vec2 s)
{
    return s.x * s.y;
}

vec3 cmap(in vec2 pos)
{
    return mix(vec3(0.1,0.6,0.8), vec3(0.5), 0.7 * tanh(dot(pos, pos)));
}

const mat2 R = mat2(0.6, 0.8, -0.8, 0.6);

void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
    vec2 uv = zoom * (2.0 * fragCoord - iResolution.xy) / iResolution.y;
    
    float d = smoothSdf(uv) - 1.0;
    d = sqrt(abs(d));
    
    vec2 samp = uv * d;
    float y = 0.0;
    float scale = 1.0;
    
    for (int i = 0; i < 4; ++i)
    {
        samp = sin(R * samp * hexSdf(samp) + vec2(iTime * speed));
        y += scale * sfield(samp);
        scale *= 0.75;
    }
    
    vec3 col = cmap(uv) / abs(y);
    col = tanh(0.1 * col);
    fragColor = vec4(col, 1);
}
