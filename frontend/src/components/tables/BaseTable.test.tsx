import { ActionIcon, Text } from "@mantine/core";
import { describe, expect, it } from "vitest";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import { LoadingProvider } from "@/contexts";
import { customRender, screen } from "@/tests";
import GroupTable from "./GroupTable";
import SimpleTable from "./SimpleTable";
import styles from "./BaseTable.module.scss";

interface Item {
  season: string;
  name: string;
}

const data: Item[] = [{ season: "Season 1", name: "Pilot" }];

const columns: ColumnDef<Item, unknown>[] = [
  { accessorKey: "name", header: "Title" },
  { id: "blank", header: "", cell: () => <span>Blank</span> },
  {
    id: "custom",
    header: () => <Text>Custom</Text>,
    cell: () => <span>Fancy</span>,
  },
  { id: "plain", cell: () => <ActionIcon aria-label="Edit">e</ActionIcon> },
];

const cellOf = (text: string) => screen.getByText(text).closest("td");

describe("BaseTable on phones", () => {
  it("labels each cell with its column's plain text header only", () => {
    customRender(<SimpleTable data={data} columns={columns} />);

    expect(cellOf("Pilot")).toHaveAttribute("data-label", "Title");
    expect(cellOf("Blank")).not.toHaveAttribute("data-label");
    expect(cellOf("Fancy")).not.toHaveAttribute("data-label");
    expect(screen.getByLabelText("Edit").closest("td")).not.toHaveAttribute(
      "data-label",
    );
  });

  it("labels group table rows and marks the group header rows", () => {
    customRender(
      <GroupTable
        data={data}
        columns={[
          { accessorKey: "season", header: "" },
          { accessorKey: "name", header: "Title" },
        ]}
        state={{ grouping: ["season"], expanded: true }}
      />,
    );

    expect(cellOf("Pilot")).toHaveAttribute("data-label", "Title");
    expect(screen.getByText("Season 1").closest("tr")).toHaveAttribute(
      "data-group",
    );
  });

  it("applies the phone layout to cells, including skeletons and empty text", () => {
    customRender(
      <SimpleTable
        data={[]}
        columns={columns}
        tableStyles={{ emptyText: "Nothing here" }}
      />,
    );
    customRender(
      <LoadingProvider value>
        <SimpleTable
          data={[]}
          columns={columns}
          tableStyles={{ placeholder: 1 }}
        />
      </LoadingProvider>,
    );

    const [emptyCell, skeletonCell] = [
      cellOf("Nothing here"),
      document.querySelector(".mantine-Skeleton-root")?.closest("td"),
    ];
    [emptyCell, skeletonCell].forEach((cell) => {
      expect(cell).toHaveClass(styles.cell);
      expect(cell).not.toHaveAttribute("data-label");
    });
  });

  it("keeps the desktop table: headers and cells still render", () => {
    customRender(<SimpleTable data={data} columns={columns} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Title" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Pilot" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });
});
