import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";

type PortalTheme = "light" | "dark";
type PortalThemeContextValue = {
  theme: PortalTheme;
  toggleTheme: () => void;
};

const STORAGE_KEY = "profia-portal-theme";
const PortalThemeContext = createContext<PortalThemeContextValue | null>(null);

export function PortalThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<PortalTheme>("light");

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem(STORAGE_KEY);
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
    } catch (error) {
      console.error("Could not load the saved portal theme:", error);
    }
  }, []);

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextTheme);
    } catch (error) {
      console.error("Could not save the portal theme:", error);
    }
  }

  return (
    <PortalThemeContext.Provider value={{ theme, toggleTheme }}>
      <div
        className={`portal-theme-root${theme === "dark" ? " dark" : ""}`}
        data-portal-theme={theme}
      >
        {children}
      </div>
    </PortalThemeContext.Provider>
  );
}

export function PortalThemeToggle() {
  const context = useContext(PortalThemeContext);
  if (!context) throw new Error("PortalThemeToggle must be used within PortalThemeProvider.");

  const isDark = context.theme === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <button
      type="button"
      className="portal-theme-toggle fixed bottom-20 right-4 z-40 grid h-10 w-10 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:bottom-5"
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      onClick={context.toggleTheme}
    >
      {isDark ? (
        <Sun aria-hidden="true" className="h-4 w-4" />
      ) : (
        <Moon aria-hidden="true" className="h-4 w-4" />
      )}
    </button>
  );
}
