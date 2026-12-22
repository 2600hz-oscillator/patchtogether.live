// TOYBOX GEN — star-nest (volumetric fractal star field, SHADERTOY single-pass)
//
// A slow drift through a 3D "kaliset" fractal rendered as a glowing volume:
// layered nebula dust, dark-matter voids and a sky full of stars.
//
// === LICENSE / PROVENANCE ===
// Port of "Star Nest" by Pablo Roman Andrioli (Kali), Shadertoy XlfGRj
// (https://www.shadertoy.com/view/XlfGRj, 16-Jun-2013). The author's own
// header, kept verbatim below, licenses it MIT.
//
// What TOYBOX changed: the three #defines `speed`, `formuparam` and the final
// brightness became card faders (`speed`, `fold`, `bright`); `zoom`/`tile`/
// `speed` defines were renamed (ST_*) so they cannot collide with fader
// uniforms. Everything else is the original code.
//
// Manifest: shadertoy:true, input:none (GEN). Params:
//   speed  — drift rate through the fractal (1 = the original pace)
//   fold   — the fractal's fold constant (the original "formuparam", 0.53)
//   bright — overall brightness
//
// ---- original header ----
// Star Nest by Pablo Roman Andrioli
// License: MIT
// ---- MIT terms (the licence named above) ----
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

#define iterations 17

#define volsteps 20
#define stepsize 0.1

#define ST_ZOOM  0.800
#define ST_TILE  0.850
#define ST_SPEED 0.010

#define brightness 0.0015
#define darkmatter 0.300
#define distfading 0.730
#define saturation 0.850


void mainImage( out vec4 fragColor, in vec2 fragCoord )
{
	//get coords and direction
	vec2 uv=fragCoord.xy/iResolution.xy-.5;
	uv.y*=iResolution.y/iResolution.x;
	vec3 dir=vec3(uv*ST_ZOOM,1.);
	float time=iTime*ST_SPEED*speed+.25;

	//mouse rotation
	float a1=.5+iMouse.x/iResolution.x*2.;
	float a2=.8+iMouse.y/iResolution.y*2.;
	mat2 rot1=mat2(cos(a1),sin(a1),-sin(a1),cos(a1));
	mat2 rot2=mat2(cos(a2),sin(a2),-sin(a2),cos(a2));
	dir.xz*=rot1;
	dir.xy*=rot2;
	vec3 from=vec3(1.,.5,0.5);
	from+=vec3(time*2.,time,-2.);
	from.xz*=rot1;
	from.xy*=rot2;

	//volumetric rendering
	float s=0.1,fade=1.;
	vec3 v=vec3(0.);
	for (int r=0; r<volsteps; r++) {
		vec3 p=from+s*dir*.5;
		p = abs(vec3(ST_TILE)-mod(p,vec3(ST_TILE*2.))); // tiling fold
		float pa,a=pa=0.;
		for (int i=0; i<iterations; i++) {
			p=abs(p)/dot(p,p)-fold; // the magic formula
			a+=abs(length(p)-pa); // absolute sum of average change
			pa=length(p);
		}
		float dm=max(0.,darkmatter-a*a*.001); //dark matter
		a*=a*a; // add contrast
		if (r>6) fade*=1.-dm; // dark matter, don't render near
		//v+=vec3(dm,dm*.5,0.);
		v+=fade;
		v+=vec3(s,s*s,s*s*s*s)*a*brightness*fade; // coloring based on distance
		fade*=distfading; // distance fading
		s+=stepsize;
	}
	v=mix(vec3(length(v)),v,saturation); //color adjust
	fragColor = vec4(v*.01*bright,1.);

}
