import { CtaContactSection } from "@/components/landing/CtaContactSection";
import { FeaturesGrid } from "@/components/landing/FeaturesGrid";
import { HeroSection } from "@/components/landing/HeroSection";
import { HowItWorksSection } from "@/components/landing/HowItWorksSection";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { PricingSection } from "@/components/landing/PricingSection";
import { RoleDemoSection } from "@/components/landing/RoleDemoSection";

/** Корневой маршрут «/»: B2B-лендинг для владельцев автосервисов. Оформление .client-ui, как у страницы записи. */
export default function Landing() {
  return (
    <div className="client-ui min-h-dvh overflow-x-clip">
      <LandingHeader />
      <main>
        <HeroSection />
        <FeaturesGrid />
        <RoleDemoSection />
        <HowItWorksSection />
        <PricingSection />
        <CtaContactSection />
      </main>
      <LandingFooter />
    </div>
  );
}
