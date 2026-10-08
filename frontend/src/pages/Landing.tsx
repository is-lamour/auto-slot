export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[30rem] flex-col justify-center gap-5 px-4 pb-16">
      <h1 className="text-3xl font-semibold tracking-tight">AutoSlot</h1>
      <p className="text-muted-foreground">
        Страница записи у каждого СТО своя: <code className="rounded bg-muted px-1.5 py-0.5 text-sm">/b/название-сто</code>.
        Ссылку на неё владелец ставит в профиль 2ГИС и Instagram.
      </p>
    </main>
  );
}
