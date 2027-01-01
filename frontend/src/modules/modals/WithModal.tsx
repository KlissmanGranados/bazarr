import { createContext, FunctionComponent } from "react";
import {
  Autocomplete,
  createTheme,
  MantineThemeProvider,
  MultiSelect,
  Select,
  TagsInput,
} from "@mantine/core";
import { ContextModalProps, ModalSettings } from "@mantine/modals";
import ErrorBoundary from "@/components/ErrorBoundary";

export type ModalComponent<P extends Record<string, unknown> = {}> =
  FunctionComponent<ContextModalProps<P>> & {
    modalKey: string;
    settings?: ModalSettings;
  };

export const StaticModals: ModalComponent[] = [];

export const ModalIdContext = createContext<string | null>(null);

// Render dropdowns inside the modal instead of portaling them to <body>. In the
// full-screen modals used on phones, a portaled dropdown flickered open and closed
// every frame (its position alternated between two references), so nothing could
// be picked.
const inModalDropdowns = { comboboxProps: { withinPortal: false } };
const modalTheme = createTheme({
  components: {
    Select: Select.extend({ defaultProps: inModalDropdowns }),
    MultiSelect: MultiSelect.extend({ defaultProps: inModalDropdowns }),
    Autocomplete: Autocomplete.extend({ defaultProps: inModalDropdowns }),
    TagsInput: TagsInput.extend({ defaultProps: inModalDropdowns }),
  },
});

const withModal = <T extends {}>(
  Content: FunctionComponent<T>,
  key: string,
  defaultSettings?: ModalSettings,
) => {
  const Comp: ModalComponent<T> = (props) => {
    const { id, innerProps } = props;

    return (
      <ModalIdContext.Provider value={id}>
        <MantineThemeProvider theme={modalTheme}>
          {/* Modals render outside the app's own boundary: without this one, an
              error in a modal leaves the whole page blank. */}
          <ErrorBoundary>
            <Content {...innerProps}></Content>
          </ErrorBoundary>
        </MantineThemeProvider>
      </ModalIdContext.Provider>
    );
  };
  Comp.modalKey = key;
  Comp.settings = defaultSettings;

  StaticModals.push(Comp as ModalComponent);
  return Comp;
};

export default withModal;
