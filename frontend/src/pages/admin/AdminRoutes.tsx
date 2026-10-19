import { Navigate, Route, Routes } from "react-router-dom";
import { RequireRole } from "@/components/admin/RequireRole";
import NotFound from "@/pages/NotFound";
import AdminLayout from "./AdminLayout";
import AuthPage from "./AuthPage";
import BaysPage from "./BaysPage";
import BookingsPage from "./BookingsPage";
import HistoryPage from "./HistoryPage";
import LoginPage from "./LoginPage";
import ProfilePage from "./ProfilePage";
import SchedulePage from "./SchedulePage";
import ServicesPage from "./ServicesPage";
import SettingsPage from "./SettingsPage";
import TeamPage from "./TeamPage";

/** Все адреса /admin/* одним ленивым чанком (App.tsx): клиент формы записи не скачивает кабинет,
    а внутри кабинета переходы между разделами мгновенные. Пути относительны /admin. */
export default function AdminRoutes() {
  return (
    <Routes>
      <Route path="auth" element={<AuthPage />} />
      <Route path="login" element={<LoginPage />} />
      <Route element={<AdminLayout />}>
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
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
