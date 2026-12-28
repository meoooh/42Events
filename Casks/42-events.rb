cask "42-events" do
  version "1.0.1-11"
  sha256 "62cf414b55fe6c72f519575966e2acae7a723e361ff426e5c728ce898057da9e"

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
