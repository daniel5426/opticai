import React, { useState, useEffect } from 'react';
import { SiteHeader } from "@/components/site-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useRouter } from '@tanstack/react-router';
import { 
  Users, 
  Plus, 
  Edit, 
  Trash2, 
  Search, 
  ArrowLeft,
  UserCheck,
  UserX,
  Building2,
  Mail,
  Phone
} from 'lucide-react';
import type { Company, Clinic, User } from '@/lib/db/schema-interface';
import { ROLE_LEVELS, isRoleAtLeast } from '@/lib/role-levels';
import { UsersTable } from '@/components/users-table';
import { UserModal } from '@/components/UserModal';
import { apiClient } from '@/lib/api-client';
import { expectData } from '@/lib/api-error';
import { LoadError } from '@/components/LoadError';
import { useUser } from '@/contexts/UserContext';

interface LocalUserWithClinic extends User {
  clinic_name?: string;
}

const ControlCenterUsersPage: React.FC = () => {
  const router = useRouter();
  const { currentUser } = useUser();
  const [company, setCompany] = useState<Company | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [users, setUsers] = useState<LocalUserWithClinic[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<LocalUserWithClinic | null>(null);



  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadFailed(false);
      
      const companyData = localStorage.getItem('controlCenterCompany');
      if (!companyData) {
        router.navigate({ to: '/control-center' });
        return;
      }
      
      const parsedCompany = JSON.parse(companyData) as Company;
      setCompany(parsedCompany);

      const agg = expectData(await apiClient.getControlCenterUsers(parsedCompany.id!)) as any;
      const clinicsResult = (agg?.clinics as Clinic[]) || [];
      const allUsers = (agg?.users as User[]) || [];
      setClinics(clinicsResult);
      const usersWithClinics = (allUsers || []).map((user: User): LocalUserWithClinic => {
        const clinic = clinicsResult.find((c: Clinic) => c.id === user.clinic_id);
        return {
          ...user,
          clinic_name: clinic?.name || 'גלובלי'
        };
      });

      setUsers(usersWithClinics);
    } catch (error) {
      console.error('Error loading users data:', error);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const handleUserSaved = (newUser: User) => {
    const userWithClinic: LocalUserWithClinic = {
      ...newUser,
      clinic_name: clinics.find(c => c.id === newUser.clinic_id)?.name || 'גלובלי'
    };
    setUsers(prev => [...prev, userWithClinic]);
  };

  const handleUserUpdated = (updatedUser: LocalUserWithClinic) => {
    const userWithClinic: LocalUserWithClinic = {
      ...updatedUser,
      clinic_name: clinics.find(c => c.id === updatedUser.clinic_id)?.name || 'גלובלי'
    };
    setUsers(prev => prev.map(u => u.id === updatedUser.id ? userWithClinic : u));
  };

  const handleUserDeleted = (userId: number) => {
    setUsers(users.filter(user => user.id !== userId));
  };



  const handleNewUser = () => {
    setIsAddModalOpen(true);
  };

  const handleEditUserClick = (user: LocalUserWithClinic) => {
    setEditingUser(user);
    setIsEditModalOpen(true);
  };

  const getRoleDisplayName = (role: string) => {
    switch (role) {
      case 'admin': return 'מנהל מערכת';
      case 'worker': return 'עובד';
      case 'viewer': return 'צופה';
      default: return role;
    }
  };


  return (
    <>
      <SiteHeader title="ניהול משתמשים" />
      <div className="flex flex-col bg-muted/50 flex-1 gap-6 h-full min-h-0" dir="rtl" style={{scrollbarWidth: 'none'}}>
        <div className="flex min-h-0 flex-1 flex-col p-4 lg:p-6">


        {loadFailed ? <LoadError className="flex-1" onRetry={loadData} /> : <UsersTable
          data={users}
          onUserDeleted={handleUserDeleted}
          onUserUpdated={handleUserUpdated as any}
          searchQuery={searchTerm}
          onSearchChange={setSearchTerm}
          onNewUser={handleNewUser}
          onEditUser={handleEditUserClick as any}
          loading={loading}
          fillHeight
        />}
        </div>
      </div>

      <UserModal
        isOpen={isAddModalOpen || isEditModalOpen}
        onClose={() => {
          setIsAddModalOpen(false)
          setIsEditModalOpen(false)
          setEditingUser(null)
        }}
        editingUser={editingUser}
        currentUser={currentUser}
        clinics={clinics.filter(c => c.id !== undefined).map(c => ({ id: c.id!, name: c.name }))}
        companyId={company?.id}
        onUserSaved={handleUserSaved}
        onUserUpdated={handleUserUpdated}
        disableRoleChange={isRoleAtLeast(editingUser?.role_level, ROLE_LEVELS.ceo) && users.filter(u => isRoleAtLeast(u.role_level, ROLE_LEVELS.ceo)).length === 1}
      />
    </>
  );
};

export default ControlCenterUsersPage;