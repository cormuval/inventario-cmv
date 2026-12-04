"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type * as React from "react";
import type { ComponentProps } from "react";

export function ThemeProvider({ children, ...props }: ComponentProps<typeof NextThemesProvider>): React.ReactElement {
    return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
