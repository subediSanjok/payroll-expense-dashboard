module.exports = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/src/test/setup.ts"],
  moduleNameMapper: { "\\\\.(css)$": "<rootDir>/src/test/styleMock.cjs" },
  transform: { "^.+\\\\.[tj]sx?$": ["ts-jest", { tsconfig: { module: "CommonJS", jsx: "react-jsx", strict: true, esModuleInterop: true } }] },
  testMatch: ["**/?(*.)+(spec|test).[tj]s?(x)"],
  clearMocks: true
};
