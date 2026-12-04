module.exports = async function selectLanguage(page, language) {
  const next =
    language ||
    ((await page.locator("html").getAttribute("lang")) === "ko" ? "en" : "ko");
  await page.locator("[data-action=language]").click();
  await page
    .locator(`[data-action=set-language][data-language=${next}]`)
    .click();
  await page.waitForFunction(
    (value) => document.documentElement.lang === value,
    next,
  );
};
