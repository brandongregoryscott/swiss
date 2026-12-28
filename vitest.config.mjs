import { configDefaults, defineConfig } from "vitest/config";

const config = defineConfig({
    test: {
        exclude: [...configDefaults.exclude, ".claude/worktrees/**"],
    },
});

export default config;
