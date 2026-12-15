import { useEffect, useState, type ReactNode } from "react";
import "./ChristmasPortalTheme.css";

const CHRISTMAS_THEME_END = Date.parse("2027-01-01T00:00:00+03:00");

const snowflakes = Array.from({ length: 38 }, (_, index) => ({
  left: `${(index * 37) % 100}%`,
  delay: `${-((index * 17) % 230) / 10}s`,
  duration: `${14 + ((index * 11) % 150) / 10}s`,
  size: `${3 + ((index * 7) % 6)}px`,
  opacity: 0.28 + ((index * 13) % 58) / 100,
}));

function Bell({ className = "" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 36" fill="none" aria-hidden="true" focusable="false">
      <path d="M16 4v3" stroke="#f4d58d" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M16 7c-5 0-8 4-8 10v7l-3 4h22l-3-4v-7c0-6-3-10-8-10Z"
        fill="#e56b32"
        stroke="#f4d58d"
        strokeWidth="1.5"
      />
      <path d="M12 30a4 4 0 0 0 8 0" fill="#f4d58d" />
      <circle cx="16" cy="5" r="2" fill="#f4d58d" />
    </svg>
  );
}

function Tree({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 88 132"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m44 4 4 8 9 1-6.5 6 1.5 9-8-4.5-8 4.5 1.5-9-6.5-6 9-1 4-8Z" fill="#f4d58d" />
      <path d="m44 21-19 27h11L17 72h17L10 105h68L54 72h17L52 48h11L44 21Z" fill="#155b3b" />
      <path d="M38 100h12v24H38z" fill="#75452f" />
      <circle cx="35" cy="51" r="3" fill="#e56b32" />
      <circle cx="52" cy="63" r="3" fill="#f4d58d" />
      <circle cx="30" cy="78" r="3" fill="#f2f0e9" />
      <circle cx="57" cy="90" r="3" fill="#e56b32" />
      <circle cx="41" cy="93" r="3" fill="#f4d58d" />
    </svg>
  );
}

function SantaFlyover() {
  return (
    <svg
      className="christmas-sleigh"
      viewBox="0 0 360 112"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g stroke="#c89b5b" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4">
        {[0, 52, 104].map((offset) => (
          <g key={offset} transform={`translate(${offset} 0)`}>
            <path d="M13 57c5-10 16-14 27-9l7 5-7 9H19l-6-5Z" fill="#9a642f" stroke="none" />
            <path d="m39 53 8-16 9 2-4 12" fill="#9a642f" stroke="none" />
            <ellipse cx="57" cy="38" rx="7" ry="5.5" fill="#9a642f" stroke="none" />
            <circle cx="62" cy="38" r="1.3" fill="#f4d58d" stroke="none" />
            <path d="m54 32-2-9-5-5m5 5 5-5m1 14 2-8 5-5m-5 5 6 1" />
            <path d="m20 61-4 14m13-13-1 14m15-14 4 13m-30-13-4 13" />
            <path d="m15 75 5 1m7 0 5 1m11-2 5 1m-33 0 5 1" />
          </g>
        ))}
        <path d="M61 49c48 12 82 13 130 10" strokeDasharray="4 5" />
        <path d="M113 49c32 10 54 11 78 10" strokeDasharray="4 5" />
        <path d="M166 49c12 6 19 9 27 10" strokeDasharray="4 5" />
        <path d="M191 72c3 9 12 14 29 14h69c21 0 34-10 38-22h-106" />
        <path d="M207 63h114l-8 12h-94c-8 0-12-4-12-12Z" fill="#8f1b22" />
        <path d="M207 78c17 14 62 18 105 9 8-2 14-7 17-13" />
        <path d="M217 82h94" stroke="#f4d58d" strokeWidth="3" />
      </g>
      <path d="M259 43c0-10 7-16 16-16s16 6 16 16v18h-32V43Z" fill="#9b1823" />
      <circle cx="275" cy="31" r="11" fill="#efc49a" />
      <path d="M265 34c2 10 18 14 24 2l-1 15h-23V34Z" fill="#fff5df" />
      <path d="M264 28c2-10 18-13 25-2l-8-1 1 7-14-2-5 4 1-6Z" fill="#c7232f" />
      <circle cx="287" cy="25" r="3.5" fill="#fff5df" />
      <path d="M253 47c-6 2-9 7-9 12" stroke="#efc49a" strokeWidth="5" strokeLinecap="round" />
      <path d="M264 60h24" stroke="#f4d58d" strokeWidth="3" />
      <rect x="231" y="46" width="17" height="16" rx="2" fill="#2f7548" />
      <path d="m239.5 46 2 16M231 54h17" stroke="#f4d58d" strokeWidth="2" />
    </svg>
  );
}

export function ChristmasPortalTheme({ children }: { children: ReactNode }) {
  const [isActive, setIsActive] = useState(() => Date.now() < CHRISTMAS_THEME_END);

  useEffect(() => {
    const remaining = CHRISTMAS_THEME_END - Date.now();
    if (remaining <= 0) {
      setIsActive(false);
      return;
    }

    const timeout = window.setTimeout(() => setIsActive(false), remaining);
    return () => window.clearTimeout(timeout);
  }, []);

  if (!isActive) return children;

  return (
    <div className="christmas-portal">
      <div className="christmas-welcome" role="note">
        <div className="christmas-sleigh-flight" aria-hidden="true">
          <SantaFlyover />
        </div>
        <Tree className="christmas-welcome-tree christmas-welcome-tree-left" />
        <Bell className="christmas-welcome-bell" />
        <span className="christmas-welcome-copy">
          <span>Merry Christmas from Profia Institute</span>
          <span className="christmas-welcome-divider" aria-hidden="true">
            ✦
          </span>
          <span className="christmas-welcome-subtitle">Wishing our community a bright season</span>
        </span>
        <Bell className="christmas-welcome-bell christmas-welcome-bell-right" />
        <Tree className="christmas-welcome-tree christmas-welcome-tree-right" />
      </div>
      <div className="christmas-snow-layer" aria-hidden="true">
        <div className="christmas-snow">
          {snowflakes.map((snowflake, index) => (
            <span
              className="christmas-snowflake"
              key={index}
              style={{
                left: snowflake.left,
                animationDelay: snowflake.delay,
                animationDuration: snowflake.duration,
                width: snowflake.size,
                height: snowflake.size,
                opacity: snowflake.opacity,
              }}
            />
          ))}
        </div>
      </div>
      <div className="christmas-portal-content">{children}</div>
    </div>
  );
}
