# frozen_string_literal: true

# The jekyll-jupyter-notebook gem converts every notebook by running `jupyter`, which locally is
# only installed in `.venv`. Without this, a new or changed notebook fails the build with "No such
# file or directory - jupyter" unless the server was started from an activated venv.
#
# The venv goes at the END of PATH, so it's only a fallback: an activated venv or a system-wide
# `jupyter` (as in CI) still wins, and `python` keeps resolving to whatever it did before.
venv_bin = %w[Scripts bin]
           .map { |dir| File.expand_path("../.venv/#{dir}", __dir__) }
           .find { |dir| File.directory?(dir) }

if venv_bin && !ENV["PATH"].split(File::PATH_SEPARATOR).include?(venv_bin)
  ENV["PATH"] = [ENV["PATH"], venv_bin].join(File::PATH_SEPARATOR)
end
