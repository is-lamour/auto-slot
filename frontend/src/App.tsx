import { BrowserRouter, Route, Routes } from "react-router-dom";
import Landing from "@/pages/Landing";
import NotFound from "@/pages/NotFound";
import BookingPage from "@/pages/client/BookingPage";
import TicketPage from "@/pages/client/TicketPage";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/b/:slug" element={<BookingPage />} />
        <Route path="/b/:slug/t/:token" element={<TicketPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
