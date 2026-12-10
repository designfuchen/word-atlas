import assert from "node:assert/strict";
import { test } from "node:test";
import { LOCALE, t } from "./index";

test("defaults to the zh locale", () => {
  assert.equal(LOCALE, "zh");
  assert.equal(t("onboarding.start"), "出发");
});

test("fills named values and leaves unknown ones in place", () => {
  assert.equal(t("onboarding.goal", { n: 10 }), "10 颗");
  assert.equal(t("onboarding.headline1"), "{count} 颗星，");
});
