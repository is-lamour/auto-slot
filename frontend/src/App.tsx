import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { RequireRole } from "@/components/admin/RequireRole";
import { ColorSchemeProvider } from "@/components/ui/ColorSchemeProvider";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { LanguageProvider } from "@/components/ui/LanguageProvider";
import { ToastProvider } from "@/components/ui/Toast";
import InviteAcceptPage from "@/pages/InviteAcceptPage";
import Landing from "@/pages/Landing";
import NotFound from "@/pages/NotFound";
import ResetPasswordPage from "@/pages/ResetPasswordPage";
import SuperadminLoginPage from "@/pages/SuperadminLoginPage";
import SuperadminPage from "@/pages/SuperadminPage";
import AdminLayout from "@/pages/admin/AdminLayout";
import AuthPage from "@/pages/admin/AuthPage";
import BaysPage from "@/pages/admin/BaysPage";
import BookingsPage from "@/pages/admin/BookingsPage";
import HistoryPage from "@/pages/admin/HistoryPage";
import ProfilePage from "@/pages/admin/ProfilePage";
import LoginPage from "@/pages/admin/LoginPage";
import SchedulePage from "@/pages/admin/SchedulePage";
import ServicesPage from "@/pages/admin/ServicesPage";
import SettingsPage from "@/pages/admin/SettingsPage";
import TeamPage from "@/pages/admin/TeamPage";
import BookingEntry from "@/pages/client/BookingEntry";
import TicketPage from "@/pages/client/TicketPage";

export default function App() {
  return (
    <ColorSchemeProvider>
    <BrowserRouter>
      <LanguageProvider>
      <ErrorBoundary>
        <ToastProvider>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/b/:slug" element={<BookingEntry />} />
          <Route path="/b/:slug/t/:token" element={<TicketPage />} />
          <Route path="/admin/auth" element={<AuthPage />} />
          <Route path="/admin/login" element={<LoginPage />} />
          <Route path="/invite/accept" element={<InviteAcceptPage />} />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<BookingsPage />} />
            <Route path="bookings" element={<Navigate to="/admin" replace />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="services" element={<RequireRole section="services"><ServicesPage /></RequireRole>} />
            <Route path="bays" element={<RequireRole section="bays"><BaysPage /></RequireRole>} />
            <Route path="schedule" element={<RequireRole section="schedule"><SchedulePage /></RequireRole>} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="team" element={<RequireRole section="team"><TeamPage /></RequireRole>} />
            <Route path="settings" element={<RequireRole section="settings"><SettingsPage /></RequireRole>} />
          </Route>
          <Route path="/superadmin/login" element={<SuperadminLoginPage />} />
          <Route path="/superadmin" element={<SuperadminPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </ToastProvider>
      </ErrorBoundary>
      </LanguageProvider>
    </BrowserRouter>
    </ColorSchemeProvider>
  );
}
