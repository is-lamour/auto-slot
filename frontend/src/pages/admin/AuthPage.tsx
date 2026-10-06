import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { verifyMagicLink } from "@/api/admin";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { getToken, setToken } from "@/lib/adminSession";
import { ta } from "@/lib/adminStrings";
import type { AccessToken } from "@/types";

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

export default function AuthPage() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!token) return;
    let alive = true;
    verifyOnce(token)
      .then((res) => {
        setToken(res.access_token);
        if (alive) navigate("/admin", { replace: true });
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [token, attempt, navigate]);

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
      ) : (
        <p role="status" className="text-muted-foreground">
          {ta.auth.checking}
        </p>
      )}
    </main>
  );
}
