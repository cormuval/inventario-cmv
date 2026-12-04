import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// components
import { ThemeSelector } from "@/shared/components/theme/theme-selector";

const setTheme = vi.fn();
let theme: string | undefined = "system";

vi.mock("next-themes", () => ({
    useTheme: () => ({ theme, setTheme })
}));

describe("ThemeSelector", () => {
    beforeEach(() => {
        setTheme.mockClear();
        theme = "system";
    });

    it.each([
        ["Claro", "light"],
        ["Oscuro", "dark"],
        ["Sistema", "system"]
    ])("cambia a tema %s", (label, value) => {
        render(<ThemeSelector />);

        fireEvent.click(screen.getByRole("button", { name: label }));

        expect(setTheme).toHaveBeenCalledWith(value);
    });

    it("no anuncia una selección antes de hidratar", () => {
        theme = undefined;

        render(<ThemeSelector />);

        expect(screen.queryByText("Tema seleccionado")).not.toBeInTheDocument();
    });
});
