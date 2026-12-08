namespace PetWorkflowOverlay;

public partial class App : System.Windows.Application
{
    protected override void OnStartup(System.Windows.StartupEventArgs args)
    {
        base.OnStartup(args);
        var host = new MainWindow();
        MainWindow = host;
        host.Start();
    }
}
