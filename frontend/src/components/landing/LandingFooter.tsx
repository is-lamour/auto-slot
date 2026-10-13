import { Link } from "react-router-dom";
import { LOGIN_PATH } from "./config";

export function LandingFooter() {
  return (
    <footer className="border-t border-border py-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>© {new Date().getFullYear()} AutoSlot · Алматы, Казахстан</p>
        <nav aria-label="Вход в систему">
          <Link to={LOGIN_PATH} className="font-medium text-foreground underline-offset-4 hover:underline">
            Вход для СТО
          </Link>
        </nav>
      </div>
    </footer>
  );
}
