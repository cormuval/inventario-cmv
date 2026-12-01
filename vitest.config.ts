import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "jsdom",
        globals: true,
        setupFiles: ["./vitest.setup.ts"],
        include: ["src/**/*.{test,spec}.{ts,tsx}"],
        exclude: ["src/**/*.integration.test.ts"]
    },
    resolve: {
        alias: {
            "@": new URL("./src", import.meta.url).pathname
        }
    }
});
