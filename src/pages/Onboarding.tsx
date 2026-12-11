import { ArrowRight, Sparkles } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useAtlas } from "../atlas/context";
import { t } from "../i18n";
import { store } from "../store/store";

const PlacementModal = lazy(() => import("../ui/PlacementModal").then((m) => ({ default: m.PlacementModal })));

const LEVELS = ["A2", "B1", "B2", "C1"] as const;

export function Onboarding() {
  const atlas = useAtlas();
  const [level, setLevel] = useState(1);
  const [goal, setGoal] = useState(10);
  const [placementOpen, setPlacementOpen] = useState(false);
  const finish = () => store.settings({ onboarded: true, startLevel: atlas.cefr.indexOf(LEVELS[level]), dailyNew: goal });
  return (
    <div className="onboard" role="dialog" aria-modal="true" aria-label={t("onboarding.label")}>
      <div className="onboard-card">
        <img className="onboard-art" src={`${import.meta.env.BASE_URL}brand/hero.webp`} alt="" />
        <div className="onboard-body">
          <p className="eyebrow">{t("onboarding.eyebrow")}</p>
          <h1 className="display">
            {t("onboarding.headline1", { count: atlas.count.toLocaleString() })}
            <br />
            {t("onboarding.headline2")}
          </h1>
          <fieldset>
            <legend>{t("onboarding.levelLegend")}</legend>
            <div className="choice-grid">
              {LEVELS.map((code, i) => (
                <button key={code} type="button" className={`choice ${level === i ? "is-on" : ""}`} onClick={() => setLevel(i)} aria-pressed={level === i}>
                  <span className={`chip chip-level lv-${code}`}>{code}</span>
                  <b>{t(`onboarding.level.${code}.name`)}</b>
                  <small>{t(`onboarding.level.${code}.desc`)}</small>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setPlacementOpen(true)}
              style={{ width: "100%", height: 40, fontSize: 13.5 }}
            >
              <Sparkles size={15} /> {t("onboarding.placement")}
            </button>
          </fieldset>
          <fieldset>
            <legend>{t("onboarding.goalLegend")}</legend>
            <div className="segmented segmented-wide">
              {[5, 10, 15, 20].map((n) => (
                <button key={n} type="button" className={goal === n ? "is-on" : ""} onClick={() => setGoal(n)} aria-pressed={goal === n}>
                  {t(n === 10 ? "onboarding.goalRecommended" : "onboarding.goal", { n })}
                </button>
              ))}
            </div>
          </fieldset>
          <button type="button" className="btn btn-primary btn-xl" onClick={finish}>
            {t("onboarding.start")} <ArrowRight size={20} />
          </button>
          <p className="muted">{t("onboarding.privacy")}</p>
        </div>
      </div>
      {placementOpen && (
        <Suspense fallback={null}>
          <PlacementModal
            open={placementOpen}
            onClose={() => setPlacementOpen(false)}
            onApplied={() => store.settings({ dailyNew: goal })}
          />
        </Suspense>
      )}
    </div>
  );
}
