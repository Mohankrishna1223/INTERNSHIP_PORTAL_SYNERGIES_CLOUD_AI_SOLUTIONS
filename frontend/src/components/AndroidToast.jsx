import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, WarningCircle, X, XCircle, Info } from "@phosphor-icons/react";

const kinds = {
  success: [CheckCircle, "Done", "var(--success)"],
  warning: [WarningCircle, "Check this", "var(--warning)"],
  error: [XCircle, "Something went wrong", "var(--danger)"],
  info: [Info, "Update", "var(--brand)"],
};

export default function AndroidToast({ banner, onClear }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const persistent = banner?.type === "error" || banner?.errors?.length;
  const clear = React.useRef(onClear);
  clear.current = onClear;
  useEffect(() => {
    if (!banner || persistent || hover || focus) return;
    const timer = setTimeout(() => clear.current?.(), 5200);
    return () => clearTimeout(timer);
  }, [banner, persistent, hover, focus]);
  useEffect(() => {
    if (!banner) { setHover(false); setFocus(false); }
  }, [banner]);
  if (!banner) return null;
  const [Icon, title, color] = kinds[banner.type] || kinds.info;
  return createPortal(
    <div className="notice" style={{ "--accent": color }} role={persistent ? "alert" : "status"}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
      <Icon size={30} weight="duotone" color={color}/>
      <div><strong>{banner.title || title}</strong><div>{banner.text}</div>
        {Array.isArray(banner.errors) && banner.errors.length > 0 &&
          <ul>{banner.errors.map((message,i) => <li key={i}>{message}</li>)}</ul>}
      </div>
      <button type="button" aria-label="Dismiss notification" onClick={() => onClear?.()}><X size={18}/></button>
    </div>, document.body
  );
}
