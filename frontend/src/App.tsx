import { lazy, Suspense, type ComponentType } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ColorSchemeProvider } from "@/components/ui/ColorSchemeProvider";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { LanguageProvider } from "@/components/ui/LanguageProvider";
import { RouteLoadingSpinner } from "@/components/ui/RouteLoadingSpinner";
import { ToastProvider } from "@/components/ui/Toast";
import { loadNamespace, type LazyNamespace } from "@/i18n";
import { LEGAL_PATHS } from "@/legal/paths";
import NotFound from "@/pages/NotFound";
import BookingEntry from "@/pages/client/BookingEntry";
import TicketPage from "@/pages/client/TicketPage";

/* В основном чанке только клиентская часть (запись, талон, витрина сети) и 404: водитель по ссылке /b/:slug
   не скачивает лендинг, кабинет и суперадминку. Ленивая страница рисуется, когда пришли и её код, и словарь:
   иначе на первом кадре мелькнули бы ключи вместо текста. */
const page = (load: () => Promise<{ default: ComponentType }>, ns: LazyNamespace) =>
  lazy(() => Promise.all([load(), loadNamespace(ns)]).then(([module]) => module));

const Landing = page(() => import("@/pages/Landing"), "landing");
const LegalPage = page(() => import("@/pages/LegalPage"), "landing");
const AdminRoutes = page(() => import("@/pages/admin/AdminRoutes"), "admin");
const InviteAcceptPage = page(() => import("@/pages/InviteAcceptPage"), "admin");
const ResetPasswordPage = page(() => import("@/pages/ResetPasswordPage"), "admin");
const SuperadminLoginPage = page(() => import("@/pages/SuperadminLoginPage"), "admin");
const SuperadminPage = page(() => import("@/pages/SuperadminPage"), "admin");

export default function App() {
  return (
    <ColorSchemeProvider>
    <BrowserRouter>
      <LanguageProvider>
      <ErrorBoundary>
        <ToastProvider>
        <Suspense fallback={<RouteLoadingSpinner />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          {Object.values(LEGAL_PATHS).map((path) => (
            <Route key={path} path={path} element={<LegalPage />} />
          ))}
          <Route path="/b/:slug" element={<BookingEntry />} />
          <Route path="/b/:slug/t/:token" element={<TicketPage />} />
          <Route path="/invite/accept" element={<InviteAcceptPage />} />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route path="/admin/*" element={<AdminRoutes />} />
          <Route path="/superadmin/login" element={<SuperadminLoginPage />} />
          <Route path="/superadmin" element={<SuperadminPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
        </ToastProvider>
      </ErrorBoundary>
      </LanguageProvider>
    </BrowserRouter>
    </ColorSchemeProvider>
  );
}
