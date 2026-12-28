cask "42-events" do
  version "1.0.1-12"
  sha256 "ae840f5a6f8eca5617752508d6e416f15de3c3b727f3063d1b297c28f557cb5e"

  url "https://github.com/meoooh/42Events/releases/download/safari-v#{version}/42-Events-#{version}-macOS.zip"
  name "42 Events"
  desc "Safari extension for viewing 42 Intra events in local time"
  homepage "https://github.com/meoooh/42Events"

  livecheck do
    url :url
    regex(/^safari-v(\d+(?:\.\d+)+(?:-\d+)?)$/i)
    strategy :github_latest
  end

  depends_on macos: :sonoma

  app "42 Events.app"

  caveats <<~EOS
    Open 42 Events, click Safari Settings… and turn on 42 Events in Extensions.
    Allow access to your 42 Intra profile in Safari and reload the page.
  EOS
end
