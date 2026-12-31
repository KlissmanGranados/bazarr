import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import Toolbox from "./Toolbox";
import styles from "./Toolbox.module.scss";

describe("Toolbox on phones", () => {
  it("gives toolbar buttons the wrapping touch target style", () => {
    customRender(
      <Toolbox>
        <Toolbox.Button icon={faTrash} className="extra">
          Delete
        </Toolbox.Button>
      </Toolbox>,
    );

    expect(screen.getByRole("button", { name: "Delete" })).toHaveClass(
      styles.button,
      "extra",
    );
  });
});
