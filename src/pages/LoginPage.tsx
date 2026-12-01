import { useEffect } from 'react';
import Login from '../components/Login';
import { useAppData } from '../context/AppDataContext';

export default function LoginPage() {
  const { handleLogin } = useAppData();

  useEffect(() => {
    document.title = 'เข้าสู่ระบบ - SYNCZAG';
  }, []);

  return <Login onLogin={handleLogin} />;
}
