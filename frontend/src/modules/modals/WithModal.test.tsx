import { FunctionComponent } from "react";
import { Autocomplete, MultiSelect, Select, TagsInput } from "@mantine/core";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MultiSelector, Selector } from "@/components/inputs";
import { customRender, screen } from "@/tests";
import withModal from "./WithModal";

const options = [
  { label: "Option 1", value: "option_1" },
  { label: "Option 2", value: "option_2" },
];
const data = ["option_1", "option_2"];

const renderInModal = (Content: FunctionComponent, key: string) => {
  const Modal = withModal(Content, key);
  customRender(
    <div data-testid="modal-body">
      <Modal id="modal-id" context={{} as never} innerProps={{}}></Modal>
    </div>,
  );
};

const openAndFindOption = async (option: string) => {
  const input = screen
    .getAllByLabelText("Pick")
    .find((element) => element.tagName === "INPUT");
  await userEvent.click(input!);
  return screen.findByText(option);
};

const cases: [string, string, FunctionComponent][] = [
  [
    "Selector",
    "Option 1",
    () => <Selector label="Pick" options={options}></Selector>,
  ],
  [
    "MultiSelector",
    "Option 1",
    () => <MultiSelector label="Pick" options={options}></MultiSelector>,
  ],
  ["Select", "option_1", () => <Select label="Pick" data={data}></Select>],
  [
    "MultiSelect",
    "option_1",
    () => <MultiSelect label="Pick" data={data}></MultiSelect>,
  ],
  [
    "Autocomplete",
    "option_1",
    () => <Autocomplete label="Pick" data={data}></Autocomplete>,
  ],
  [
    "TagsInput",
    "option_1",
    () => <TagsInput label="Pick" data={data}></TagsInput>,
  ],
];

describe("withModal dropdowns", () => {
  // Full-screen modals on phones: a dropdown portaled to <body> flickered open and
  // closed every frame, so nothing could be picked. Inside a modal it renders in place.
  it.each(cases)(
    "keeps the %s dropdown inside the modal",
    async (name, option, Content) => {
      renderInModal(Content, `test-modal-${name}`);

      const shown = await openAndFindOption(option);

      expect(screen.getByTestId("modal-body")).toContainElement(shown);
    },
  );

  it("keeps portaling the dropdown outside modals", async () => {
    customRender(
      <div data-testid="page-body">
        <Selector label="Pick" options={options}></Selector>
      </div>,
    );

    const shown = await openAndFindOption("Option 1");

    expect(screen.getByTestId("page-body")).not.toContainElement(shown);
  });
});

describe("withModal errors", () => {
  it("keeps the page alive when the content of a modal fails", () => {
    const silenced = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const Modal = withModal(() => {
      throw new Error("modal content failed");
    }, "test-modal-error");

    customRender(
      <div>
        <span>page content</span>
        <Modal id="modal-id" context={{} as never} innerProps={{}}></Modal>
      </div>,
    );

    expect(screen.getByText("page content")).toBeInTheDocument();
    expect(screen.getByText(/modal content failed/)).toBeInTheDocument();
    silenced.mockRestore();
  });
});
