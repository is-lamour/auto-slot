import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "@/i18n";

/** Последний рубеж: исключение при рендере показывает понятный экран с «Обновить страницу», а не белый лист. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Ошибка интерфейса:", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">{i18n.t("crash.title", { ns: "common" })}</h1>
        <p className="text-muted-foreground">{i18n.t("crash.text", { ns: "common" })}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-12 items-center justify-center rounded-lg bg-brand px-5 font-semibold text-brand-foreground hover:brightness-95"
        >
          {i18n.t("crash.reload", { ns: "common" })}
        </button>
      </main>
    );
  }
}
