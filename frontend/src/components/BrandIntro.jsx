import React, { useEffect, useRef, useState } from "react";

// Adjacent triangles share edges so the glass covers the viewport before it breaks.
const rim = [[0,0],[17,0],[43,0],[62,0],[91,0],[100,0],[100,28],[100,61],[100,83],
  [100,100],[69,100],[51,100],[22,100],[0,100],[0,71],[0,57],[0,18]];
const inner = rim.map(([x,y], i) => {
  const scale = .23 + (i * 7 % 11) / 36;
  return [50 + (x-50)*scale, 50 + (y-50)*scale];
});
const shards = rim.flatMap((point,i) => {
  const j = (i+1)%rim.length;
  return [[[50,50],inner[i],inner[j]], [inner[i],point,rim[j]], [inner[i],rim[j],inner[j]]];
}).map((triangle,i) => {
  const [x,y] = [0,1].map(axis => triangle.reduce((sum,p) => sum+p[axis],0)/3-50);
  const length = Math.hypot(x,y);
  return <polygon key={i} pathLength="1" points={triangle.join(" ")} style={{
    "--dx": x/length*76+"vw", "--dy": y/length*76+"vh",
    "--spin": (i%2 ? 1 : -1)*(25+i%9*8)+"deg", "--delay": length*5+"ms",
    fill: ["#b6ecff99","#e0faff80","#699edd88","#f0fbffb0"][i%4]
  }}/>;
});

export function GlassReveal({ onFinish }) {
  const layer = useRef(null);
  useEffect(() => {
    let active = true;
    const finish = () => { if (active) onFinish(true); };
    const fallback = setTimeout(finish, 3800);
    const animations = layer.current.getAnimations?.({ subtree: true });
    if (animations?.length) {
      Promise.allSettled(animations.map(animation => animation.finished)).then(finish);
    }
    return () => { active = false; clearTimeout(fallback); };
  }, [onFinish]);

  return (
    <div ref={layer} className="glass-reveal" aria-hidden="true">
      <img className="glass-logo" src="/logo.png" alt="" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">{shards}</svg>
    </div>
  );
}

export default function BrandIntro() {
  const dialog = useRef(null);
  const [phase, setPhase] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "done" : "start");

  useEffect(() => {
    if (phase === "done") return;
    const el = dialog.current;
    el.showModal();
    const timer = setTimeout(() => setPhase("done"), 1550);
    return () => { clearTimeout(timer); el.close(); };
  }, [phase]);

  if (phase === "done") return null;
  return (
    <dialog ref={dialog} className="brand-intro"
      aria-label="Synergy Cloud AI Solutions" onCancel={() => setPhase("done")}>
      <button type="button" aria-label="Continue to sign in" onClick={() => setPhase("done")}>
        <span className="brand-mark"><img src="/logo.png" alt="" /></span>
        <strong>Synergy Cloud AI Solutions</strong>
      </button>
    </dialog>
  );
}
