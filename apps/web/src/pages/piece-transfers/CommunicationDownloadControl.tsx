import DownloadControl from "../../components/DownloadControl";
import { useQueryClient } from "@tanstack/react-query";
import { downloadPieceTransferFile, downloadPieceTransferMessageFile } from "../../features/piece-transfers/piece-transfer.api";

export default function CommunicationDownloadControl({
  transferId, messageId, index = 0, fileName, bytes, iconOnly = true, buttonClassName, disabled,
}: {
  transferId: string;
  messageId?: string;
  index?: number;
  fileName: string;
  bytes?: number;
  iconOnly?: boolean;
  buttonClassName?: string;
  disabled?: boolean;
}) {
  const queryClient = useQueryClient();
  return (
    <DownloadControl
      key={`${transferId}:${messageId ?? ""}:${index}:${fileName}`}
      fileName={fileName}
      bytes={bytes}
      iconOnly={iconOnly}
      disabled={disabled}
      buttonClassName={buttonClassName}
      download={async (options) => {
        if (messageId) {
          await downloadPieceTransferMessageFile(transferId, messageId, index, fileName, options);
          return;
        }
        await downloadPieceTransferFile(transferId, fileName, options);
        void queryClient.invalidateQueries({ queryKey: ["piece-transfers"] });
      }}
    />
  );
}
