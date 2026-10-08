import type { CurrencyCode } from "@/lib/currency";

/** Контракты публичного API (см. backend/app/schemas/public.py). */

export type ISODate = string; // YYYY-MM-DD
export type BookingStatus = "pending" | "confirmed" | "rejected" | "completed" | "cancelled";

/** Оформление страницы записи. Придёт с backend, когда добавим настройки в админке. */
export interface OrgTheme {
  /** Фирменный цвет, hex (#RRGGBB). Окрашивает главные действия и выбранные элементы. */
  brand?: string;
  /** Скругление интерфейса. */
  radius?: "sharp" | "soft" | "round";
  /** Логотип и баннер: data-URL загруженного файла (или старая https-ссылка). Нет — рисуем стандартные. */
  logoUrl?: string | null;
  bannerUrl?: string | null;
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
  /** Код валюты цен (ISO 4217); старый ответ без поля — тенге */
  currency?: CurrencyCode;
  extra_phone?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  website?: string | null;
  auto_confirm: boolean;
  /** false — Telegram СТО не привязан, запись из виджета закрыта; старый ответ без поля — открыта */
  online_booking?: boolean;
  services: ServicePublic[];
  theme?: OrgTheme | null;
}

/** Ответ GET /slots/range: дни подряд; прошедший день или день за горизонтом записи — пустой */
export interface SlotsRangeResponse {
  service_id: string;
  timezone: string;
  days: { date: ISODate; slots: string[] }[]; // слоты — "HH:MM" в часовом поясе СТО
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
  /** Скрытое поле-ловушка от ботов: человек его не заполняет, непустое значение backend отклоняет */
  user_note?: string;
}

export interface BookingPublic {
  id: string;
  status: BookingStatus;
  start_time: string; // ISO с оффсетом СТО
  end_time: string;
  /** Название, цена и валюта — снимок на момент записи (правка прайса их не меняет) */
  service_name: string;
  service_price: number;
  currency?: CurrencyCode;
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

/* ── Админка (см. backend/app/schemas/admin.py, admin_config.py) ─────────── */

export interface AccessToken {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface AdminOrganization {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: CurrencyCode;
}

export interface AdminServiceRef {
  id: string;
  name: string;
  price: number;
  duration_minutes: number;
}

export interface AdminBayRef {
  id: string;
  name: string;
}

export interface AdminBooking {
  id: string;
  status: BookingStatus;
  source: "client_widget" | "manual_admin";
  start_time: string; // ISO с оффсетом СТО
  end_time: string;
  /** Снимок услуги на момент записи */
  service: AdminServiceRef;
  /** Валюта цены на момент записи; старый ответ без поля — валюта СТО */
  currency?: CurrencyCode;
  work_bay: AdminBayRef;
  client_name: string;
  /** null — запись мастера без телефона / без авто (клиент «с улицы») */
  client_phone: string | null;
  car_brand_model: string | null;
  car_plate: string | null;
  comment: string | null;
  created_at: string;
}

export interface AdminBay {
  id: string;
  name: string;
  is_active: boolean;
  sort_order: number;
}

export interface AdminService {
  id: string;
  name: string;
  description: string | null;
  price: number;
  duration_minutes: number;
  is_active: boolean;
}

export interface QuickBookingCreate {
  service_id: string;
  date: ISODate;
  time: string; // "HH:MM" в поясе СТО
  work_bay_id?: string | null;
  /** Обязательны только услуга и время. Пустое имя сервер заменит на «Клиент с улицы» */
  client_name?: string | null;
  client_phone?: string | null;
  car_brand_model?: string | null;
  car_plate?: string | null;
  comment?: string | null;
}

export interface ServiceInput {
  name: string;
  description: string | null;
  price: number;
  duration_minutes: number;
  is_active?: boolean;
}

export interface BayInput {
  name?: string;
  sort_order?: number;
  is_active?: boolean;
}

export interface TimeWindow {
  start: string; // "HH:MM"
  end: string;
}

export interface DaySchedule {
  day_of_week: number; // 0=Пн … 6=Вс
  is_day_off: boolean;
  windows: TimeWindow[];
}

export interface ScheduleException {
  id: string;
  date: ISODate;
  reason: string | null;
  is_day_off: boolean;
  start_time: string | null;
  end_time: string | null;
}

export interface ExceptionInput {
  date: ISODate;
  reason?: string | null;
  is_day_off: boolean;
  start_time?: string | null;
  end_time?: string | null;
}

export interface AdminSchedule {
  timezone: string;
  days: DaySchedule[];
  exceptions: ScheduleException[];
}

export interface AdminTheme {
  brand: string | null;
  radius: "sharp" | "soft" | "round" | null;
  logo_url: string | null;
  banner_url: string | null;
}

export interface AdminOrganizationFull extends AdminOrganization {
  phone: string;
  address: string;
  city: string;
  extra_phone: string | null;
  whatsapp: string | null;
  instagram: string | null;
  website: string | null;
  auto_confirm: boolean;
  slot_step_minutes: number;
  min_lead_minutes: number;
  pending_timeout_minutes: number;
  pending_timeout_action: "confirm" | "reject";
  theme: AdminTheme;
}

export interface OrganizationPatch {
  name?: string;
  phone?: string;
  address?: string;
  city?: string;
  timezone?: string;
  currency?: CurrencyCode;
  /** null или пустая строка очищает контакт */
  extra_phone?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  website?: string | null;
  auto_confirm?: boolean;
  pending_timeout_minutes?: number;
  pending_timeout_action?: "confirm" | "reject";
  theme?: Partial<AdminTheme>;
}

/* ── Superadmin (см. backend/app/schemas/superadmin.py) ──────────────────── */

export interface SuperadminOrgInput {
  name: string;
  slug: string;
  /** E.164, например +77011234567 */
  phone: string;
  address: string;
  city: string;
  /** Не указаны — сервер подставит по коду страны телефона */
  currency?: CurrencyCode;
  timezone?: string;
}

export interface SuperadminOrgCreated {
  id: string;
  name: string;
  slug: string;
  booking_url: string;
  bind_token: string;
  /** null — на сервере не задан TELEGRAM_BOT_USERNAME */
  bind_url: string | null;
  bind_group_url: string | null;
}

export interface SuperadminLoginLink {
  login_url: string;
  expires_in_minutes: number;
}

export interface SuperadminOrgListItem {
  id: string;
  name: string;
  slug: string;
  phone: string;
  address: string;
  city: string;
  timezone: string;
  /** false — СТО отключено: виджет и вход мастера закрыты, данные целы */
  is_active: boolean;
  telegram_linked: boolean;
  created_at: string;
}

/** PATCH /superadmin/organizations/{id}: присылаются только изменённые поля. */
export interface SuperadminOrgPatch {
  name?: string;
  slug?: string;
  address?: string;
  /** E.164 */
  phone?: string;
  timezone?: string;
  is_active?: boolean;
}

export interface SuperadminOrgUpdated extends SuperadminOrgListItem {
  booking_url: string;
}

export interface SuperadminOrgLinks {
  name: string;
  slug: string;
  /** true — новая привязка заменит текущий чат */
  telegram_linked: boolean;
  booking_url: string;
  bind_url: string | null;
  bind_group_url: string | null;
}
