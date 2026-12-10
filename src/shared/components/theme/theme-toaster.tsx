"use client";

import { useTheme } from "next-themes";
import type * as React from "react";
import { Toaster } from "sonner";

export function ThemeToaster(): React.ReactElement {
    const { resolvedTheme } = useTheme();
    const theme = resolvedTheme === "dark" ? "dark" : "light";

    return <Toaster richColors position="top-right" theme={theme} />;
}
