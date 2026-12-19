import next from "@next/eslint-plugin-next";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
export default [
  { ignores: [".next/**", "node_modules/**"] },
  ...ts.configs.recommended,
  {
    plugins: { "react-hooks": hooks, "@next/next": next },
    rules: { ...next.configs.recommended.rules, ...hooks.configs.recommended.rules },
  },
];
