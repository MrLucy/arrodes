export default {
  extends: ["stylelint-config-standard"],
  rules: {
    "import-notation": "string",
    "hue-degree-notation": "number",
    "lightness-notation": "number",
    "at-rule-prelude-no-invalid": [true, { ignoreAtRules: ["apply"] }],
    "at-rule-no-unknown": [
      true,
      {
        ignoreAtRules: [
          "apply",
          "config",
          "custom-variant",
          "plugin",
          "reference",
          "source",
          "tailwind",
          "theme",
          "utility",
          "variant",
        ],
      },
    ],
  },
};
