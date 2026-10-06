import { Link } from "react-router-dom";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[30rem] flex-col justify-center gap-4 px-4 pb-16">
      <h1 className="text-2xl font-semibold tracking-tight">Страница не найдена</h1>
      <p className="text-muted-foreground">Проверьте адрес. Запись у СТО открывается по ссылке вида /b/название-сто.</p>
      <Link to="/" className="font-medium underline underline-offset-4">
        На главную
      </Link>
    </main>
  );
}
