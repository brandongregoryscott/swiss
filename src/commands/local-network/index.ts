import { SwissCommand } from "../../shared/command.js";
import { Exec } from "../../shared/exec.js";

// The deepest link there is: System Settings has none to a single app's toggle.
const SETTINGS_URL =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";

class LocalNetwork extends SwissCommand {
    static override description = `Open the Local Network privacy settings, to fix Chrome not reaching apps on your network.

macOS sometimes blocks Google Chrome from local network addresses even though it's allowed. Turning its toggle off and on again often fixes it; if it doesn't, restart your Mac.`;

    static override examples = ["<%= config.bin %> <%= command.id %>"];

    async run(): Promise<void> {
        await this.parse(LocalNetwork);

        if (process.platform !== "darwin") {
            this.error("Local Network privacy settings are only on macOS");
        }

        await Exec.run("open", [SETTINGS_URL]);
        this.log("Opened the Local Network privacy settings");
        this.log(
            `Turn ${this.style("bold", "Google Chrome")} off and on again, then reload the page`
        );
        this.log(this.style("dim", "If that doesn't work, restart your Mac"));
    }
}

export default LocalNetwork;
