import { useParams } from "react-router-dom";
import BookingPage from "./BookingPage";
import CompanyPage from "./CompanyPage";

/** Адрес /b/<slug>: СТО открывается как раньше; если такого СТО нет, пробуем витрину сети с этим slug. */
export default function BookingEntry() {
  const { slug = "" } = useParams();
  return <BookingPage notFoundFallback={<CompanyPage slug={slug} />} />;
}
