import { FunctionComponent } from "react";
import { Trans } from "react-i18next";
import { Badge } from "@mantine/core";
import { faSearch } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import Language from "./Language";

interface Props {
  language: Language.Info;
  pending: boolean;
  onClick: () => Promise<unknown>;
}

// A missing language that searches for itself when pressed.
const SearchLanguageBadge: FunctionComponent<Props> = ({
  language,
  pending,
  onClick,
}) => (
  <Badge
    component="button"
    type="button"
    color={pending ? "secondary" : undefined}
    leftSection={<FontAwesomeIcon icon={faSearch} />}
    mih={{ base: 44, sm: "auto" }}
    miw={44}
    style={{ cursor: "pointer" }}
    onClick={onClick}
  >
    <Trans
      i18nKey="<1></1> missing"
      components={{
        1: <Language.Text span value={language}></Language.Text>,
      }}
    />
  </Badge>
);

export default SearchLanguageBadge;
