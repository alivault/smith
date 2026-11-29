Pod::Spec.new do |s|
  s.name           = 'SmithKeyCommands'
  s.version        = '1.0.0'
  s.summary        = 'Hardware keyboard commands for the Smith app'
  s.description    = 'Puts the Smith commands in the iPad menu bar as UIKeyCommands.'
  s.author         = 'Smith'
  s.homepage       = 'https://smith.aliabbas.net'
  s.license        = { :type => 'MIT' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift}"
end
