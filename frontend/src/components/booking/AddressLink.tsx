import { MapPin } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/admin/Modal";
import { cn } from "@/lib/cn";
import { getPreferredMap, mapLinks, mobileMapLinks, openMap, setPreferredMap, type MapId } from "@/lib/maps";
import { detectPlatform } from "@/lib/platform";

/** Адрес-кнопка. Компьютер: меню «2ГИС / Яндекс Карты / Google Maps» со ссылками.
    Телефон: шторка с приложениями (iOS — + Apple Maps, Android — + Google Maps) и «Запомнить мой выбор»;
    после запоминания адрес открывает любимое приложение сразу, а выбор можно сменить ссылкой под адресом. */
export function AddressLink({
  address,
  city,
  align = "left",
  icon = true,
  variant = "link",
  className,
}: {
  address: string;
  city?: string;
  align?: "left" | "right";
  icon?: boolean;
  /** "button" — заметная кнопка «Маршрут» во всю ширину (талон) вместо текста адреса */
  variant?: "link" | "button";
  className?: string;
}) {
  const { t } = useTranslation("client");
  const asButton = variant === "button";
  const platform = useMemo(() => detectPlatform(), []);
  const mobile = platform !== "desktop";
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const [pref, setPref] = useState<MapId | null>(() => (mobile ? getPreferredMap() : null));
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open || mobile) return; // у шторки свои Escape и закрытие по фону
    const onDown = (e: Event) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, mobile]);

  const links = mobile ? mobileMapLinks(platform, address, city) : mapLinks(address, city);
  // сохранённое приложение могло не подойти этой платформе (например, Apple Maps на Android) — тогда спрашиваем снова
  const favorite = links.find((l) => l.id === pref);

  const onAddressClick = () => {
    if (mobile && favorite) return openMap(favorite);
    setRemember(false);
    setOpen((v) => !v);
  };

  const choose = (id: MapId) => {
    const link = links.find((l) => l.id === id);
    if (!link) return;
    setPreferredMap(remember ? id : null);
    setPref(remember ? id : null);
    setOpen(false);
    openMap(link);
  };

  return (
    <span
      ref={root}
      className={cn(
        "relative max-w-full flex-col",
        asButton ? "flex w-full items-center" : "inline-flex",
        !asButton && (align === "right" ? "items-end" : "items-start"),
      )}
    >
      <button
        type="button"
        aria-haspopup={mobile && favorite ? undefined : mobile ? "dialog" : "menu"}
        aria-expanded={mobile && favorite ? undefined : open}
        onClick={onAddressClick}
        className={cn(
          asButton
            ? "inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand px-5 text-base font-semibold text-brand-foreground shadow-btn transition-[filter,transform] duration-200 hover:brightness-95 active:scale-[0.98]"
            : // -my/py: зона нажатия не меньше 24 px (WCAG 2.5.8) без сдвига вёрстки
              "-my-0.5 flex items-start gap-1.5 py-0.5 text-left underline decoration-muted-foreground/50 decoration-dotted underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground",
          className,
        )}
      >
        {asButton ? (
          <>
            <MapPin className="size-4" aria-hidden />
            {t("maps.route")}
          </>
        ) : (
          <>
            {icon && <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />}
            <span>{address}</span>
          </>
        )}
      </button>

      {mobile && favorite && (
        <button
          type="button"
          onClick={() => {
            setRemember(true);
            setOpen(true);
          }}
          className="mt-1 min-h-8 text-xs text-muted-foreground underline underline-offset-2"
        >
          {t("maps.changeApp", { label: favorite.label })}
        </button>
      )}

      {open && !mobile && (
        <div
          role="menu"
          aria-label={t("maps.open")}
          className={cn(
            "absolute top-full z-30 mt-2 rounded-lg border border-border bg-surface p-1 text-foreground shadow-lg",
            asButton ? "inset-x-0" : cn("w-56", align === "right" ? "right-0" : "left-0"),
          )}
        >
          <p className="px-3 pb-1 pt-2 text-xs text-muted-foreground">{t("maps.open")}</p>
          {links.map((l) => (
            <a
              key={l.id}
              role="menuitem"
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="flex h-11 items-center rounded-md px-3 text-[15px] font-medium transition-colors hover:bg-muted"
            >
              {l.label}
            </a>
          ))}
        </div>
      )}

      {open && mobile && (
        <Modal title={t("maps.open")} onClose={() => setOpen(false)}>
          <ul role="list" className="overflow-hidden rounded-lg border border-border bg-surface">
            {links.map((l) => (
              <li key={l.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => choose(l.id)}
                  className="flex h-12 w-full items-center px-4 text-left text-[15px] font-medium transition-colors hover:bg-muted"
                >
                  {l.label}
                </button>
              </li>
            ))}
          </ul>
          <label className="mt-4 flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-[hsl(var(--brand))]"
            />
            <span>
              {t("maps.remember")}
              <span className="block text-xs text-muted-foreground">{t("maps.rememberHint")}</span>
            </span>
          </label>
        </Modal>
      )}
    </span>
  );
}
