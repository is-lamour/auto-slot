/** Контракты публичного API (см. backend/app/schemas/public.py). */

export type ISODate = string; // YYYY-MM-DD
export type BookingStatus = "pending" | "confirmed" | "rejected" | "completed" | "cancelled";

/** Оформление страницы записи. Придёт с backend, когда добавим настройки в админке. */
export interface OrgTheme {
  /** Фирменный цвет, hex (#RRGGBB). Окрашивает главные действия и выбранные элементы. */
  brand?: string;
  /** Скругление интерфейса. */
  radius?: "sharp" | "soft" | "round";
  logoUrl?: string;
}

export interface ServicePublic {
  id: string;
  name: string;
  description: string | null;
  price: number;
  duration_minutes: number;
}

export interface OrganizationPublic {
  name: string;
  slug: string;
  phone: string;
  address: string;
  city: string;
  timezone: string;
  auto_confirm: boolean;
  services: ServicePublic[];
  theme?: OrgTheme | null;
}

export interface SlotsResponse {
  date: ISODate;
  service_id: string;
  timezone: string;
  slots: string[]; // "HH:MM" в часовом поясе СТО
}

export interface BookingCreate {
  service_id: string;
  date: ISODate;
  time: string;
  client_name: string;
  client_phone: string;
  car_brand_model: string;
  car_plate?: string | null;
  comment?: string | null;
}

export interface BookingPublic {
  id: string;
  status: BookingStatus;
  start_time: string; // ISO с оффсетом СТО
  end_time: string;
  service_name: string;
  service_price: number;
  organization_name: string;
  organization_address: string;
  organization_phone: string;
  car_brand_model: string;
  car_plate: string | null;
}

/** Ответ на создание записи: единственный раз, когда backend отдаёт секрет ссылки на талон. */
export interface BookingCreated extends BookingPublic {
  manage_token: string;
}
