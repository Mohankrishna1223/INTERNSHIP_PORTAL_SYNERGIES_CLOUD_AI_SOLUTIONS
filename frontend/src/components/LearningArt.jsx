import React from "react";

export default function LearningArt() {
  function follow(event) {
    const svg = event.currentTarget;
    const box = svg.getBoundingClientRect();
    svg.style.setProperty("--tilt", ((event.clientX - box.left) / box.width - .5) * 16 + "deg");
  }

  return (
    <svg className="learning-art" viewBox="0 0 440 260" aria-hidden="true"
      onPointerMove={follow} onPointerLeave={e => e.currentTarget.style.removeProperty("--tilt")}>
      <ellipse cx="220" cy="136" rx="205" ry="76" transform="rotate(-17 220 136)" stroke="#aeeaff" strokeOpacity=".45" strokeDasharray="5 7" fill="none"/>
      <g fill="#bcfff4">
        <path id="spark" d="M75 55q0 14 14 14-14 0-14 14 0-14-14-14 14 0 14-14"/>
        <use href="#spark" x="295" y="104"/><use href="#spark" x="182" y="-46"/>
        <circle cx="99" cy="207" r="4"/><circle cx="392" cy="77" r="3"/>
      </g>
      <g className="art-device">
        <g transform="translate(126 32) skewY(9)">
          <rect width="194" height="133" rx="13" fill="#83afff" x="6" y="-4"/>
          <rect width="194" height="133" rx="13" fill="#e2f6ff"/>
          <rect x="8" y="8" width="178" height="117" rx="8" fill="#101f56"/>
          {[0,1,2].map(i => <circle key={i} cx={21+i*10} cy="20" r="3" fill={["#ff9386","#ffdc79","#66efcc"][i]}/>)}
          <g strokeWidth="6" strokeLinecap="round" fill="none">
            <path stroke="#94afff" d="M24 40h56M40 56h24M40 88h48M24 104h22"/>
            <path stroke="#67efdb" d="M76 56h32M52 72h48M122 72h24"/>
            <path stroke="#ffcb79" d="M92 40h30M58 104h44"/>
          </g>
          <path fill="#86adf9" d="M0 126h194v10l-67 51H-62q-9 0-9-10Z"/>
          <path fill="#e3f5ff" d="M0 126h194l-67 51H-71Z"/>
          <path fill="#6c92df" d="M10 132h160l-31 23H-22Z"/>
          <path stroke="#dbeaff" strokeWidth="3" strokeDasharray="10 3" d="M11 138h148M1 144h148M-9 150h148"/>
          <path fill="#adcbff" d="M37 159h55l-17 13H20Z"/>
        </g>
        <g className="art-token">
          <rect x="283" y="37" width="72" height="66" rx="18" fill="#69f4d5" transform="rotate(10 319 70)"/>
          <path d="m302 69 12 13 24-25" fill="none" stroke="#123771" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"/>
        </g>
        <g transform="translate(60 123) rotate(-12)">
          <rect width="78" height="52" rx="13" fill="#ffcd76"/>
          <path d="m24 17-10 9 10 9m30-18 10 9-10 9M44 12 34 40" fill="none" stroke="#482e64" strokeWidth="4" strokeLinecap="round"/>
        </g>
      </g>
    </svg>
  );
}
