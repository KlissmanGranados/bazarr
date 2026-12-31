import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Code, Table } from "@mantine/core";
import { commandOptions } from "@/pages/Settings/SubtitleProcessing/options";
import styles from "./SubtitleFlow.module.scss";

/** The variables a post-processing command receives. */
export const CommandVariables: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Table highlightOnHover fs="sm" className={styles.variables}>
      <tbody>
        {commandOptions.map((op, idx) => (
          <tr key={idx}>
            <td>
              <Code>{op.option}</Code>
            </td>
            <td>{t(op.description)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
};
