import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import Landing from "@/pages/Landing";
import NotFound from "@/pages/NotFound";
import SuperadminLoginPage from "@/pages/SuperadminLoginPage";
import SuperadminPage from "@/pages/SuperadminPage";
import AdminLayout from "@/pages/admin/AdminLayout";
import AuthPage from "@/pages/admin/AuthPage";
import BaysPage from "@/pages/admin/BaysPage";
import BookingsPage from "@/pages/admin/BookingsPage";
import HistoryPage from "@/pages/admin/HistoryPage";
import LoginPage from "@/pages/admin/LoginPage";
import SchedulePage from "@/pages/admin/SchedulePage";
import ServicesPage from "@/pages/admin/ServicesPage";
import SettingsPage from "@/pages/admin/SettingsPage";
import BookingPage from "@/pages/client/BookingPage";
import TicketPage from "@/pages/client/TicketPage";

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/b/:slug" element={<BookingPage />} />
          <Route path="/b/:slug/t/:token" element={<TicketPage />} />
          <Route path="/admin/auth" element={<AuthPage />} />
          <Route path="/admin/login" element={<LoginPage />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<BookingsPage />} />
            <Route path="bookings" element={<Navigate to="/admin" replace />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="services" element={<ServicesPage />} />
            <Route path="bays" element={<BaysPage />} />
            <Route path="schedule" element={<SchedulePage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="/superadmin/login" element={<SuperadminLoginPage />} />
          <Route path="/superadmin" element={<SuperadminPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
