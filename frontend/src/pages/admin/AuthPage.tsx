import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { previewMagicLink, verifyMagicLink } from "@/api/admin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { getToken, hasPersistentToken, setToken } from "@/lib/adminSession";
import { useTa } from "@/lib/useTa";
import type { AccessToken, MagicLinkPreview } from "@/types";

/* Токен одноразовый. StrictMode в dev запускает эффект дважды — без общего промиса
   второй вызов получил бы отказ и «сжёг» вход. Поэтому один токен = один запрос. */
const inflight = new Map<string, Promise<AccessToken>>();
const verifyOnce = (token: string) => {
  let p = inflight.get(token);
  if (!p) {
    p = verifyMagicLink(token).finally(() => inflight.delete(token));
    inflight.set(token, p);
  }
  return p;
};

/** Вход по одноразовой ссылке (бот, суперадмин). Если в браузере уже есть обычный вход, а ссылка ведёт на другой
    кабинет, сначала спрашиваем: молча подменить сессию владельца сети односторонним токеном точки нельзя.
    Ссылки суперадмина (режим поддержки) открываются во вкладочной сессии и обычный вход не трогают. */
export default function AuthPage() {
  const ta = useTa();
  const [params] = useSearchParams();
  const token = params.get("token");
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ask, setAsk] = useState<MagicLinkPreview | null>(null);
  const [confirmed, setConfirmed] = useState(0);

  useEffect(() => {
    if (!token) return;
    let alive = true;

    const exchange = () =>
      verifyOnce(token)
        .then((res) => {
          setToken(res.access_token, res.session === "tab" ? "tab" : "persistent");
          if (alive) navigate("/admin", { replace: true });
        })
        .catch(() => {
          if (alive) setFailed(true);
        });

    // Обычного входа нет — спрашивать не о чем (самый частый случай)
    if (!hasPersistentToken() || confirmed > 0) {
      void exchange();
    } else {
      // Предпросмотр не расходует ссылку. Не получился (старый сервер, сеть) — решает сам обмен токена
      previewMagicLink(token)
        .then((p) => {
          if (!alive) return;
          if (p.session === "tab") void exchange();
          else setAsk(p);
        })
        .catch(() => void exchange());
    }
    return () => {
      alive = false;
    };
  }, [token, attempt, confirmed, navigate]);

  if (!token && getToken()) return <Navigate to="/admin" replace />;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-10">
      {!token ? (
        <>
          <Alert>{ta.auth.noToken}</Alert>
          <Link to="/admin/login" className="text-sm font-medium underline">
            {ta.auth.toLogin}
          </Link>
        </>
      ) : failed ? (
        <>
          <h1 className="text-xl font-semibold">{ta.auth.failedTitle}</h1>
          <p className="text-muted-foreground">{ta.auth.failedText}</p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="md"
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              {ta.auth.retry}
            </Button>
            <Link to="/admin/login" className="inline-flex h-11 items-center px-3 text-sm font-medium underline">
              {ta.auth.toLogin}
            </Link>
          </div>
        </>
      ) : ask ? (
        <>
          <h1 className="text-xl font-semibold">{ta.support.alreadyTitle}</h1>
          <p className="text-muted-foreground">
            {ta.support.alreadyText(ask.detail ? `${ask.name} — ${ask.detail}` : ask.name)}
          </p>
          <p className="text-sm text-muted-foreground">{ta.support.alreadyNote}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="flex-1" onClick={() => navigate("/admin", { replace: true })}>
              {ta.support.keep}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => {
                setAsk(null);
                setConfirmed((n) => n + 1);
              }}
            >
              {ta.support.replace}
            </Button>
          </div>
        </>
      ) : (
        <p role="status" className="text-muted-foreground">
          {ta.auth.checking}
        </p>
      )}
    </main>
  );
}
